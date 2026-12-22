import type { TableSpec } from '../schema/types.ts';
import { hashId, rowIdFor } from './codec.ts';
import { type Filter, type Row, matches, sortRows } from './filters.ts';
import { MAX_TX_OPS, type ListOptions, type Store, type Write } from './store.ts';
import { ApiError, PartDone } from './errors.ts';
import { inBatches } from './batches.ts';

type Pending = { kind: 'create' | 'update' | 'delete'; spec: TableSpec; row: Row | null; permissions?: string[]; base?: Row };

/** Leaves room beside the first part for the few writes of the operation itself. */
const FIRST_PART_OPS = 90;

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * One API operation. Reads see committed rows plus this operation's own pending writes; commit()
 * sends every write, and the guard revisions taken at the start, in one transaction.
 */
export class UnitOfWork {
  readonly store: Store;
  readonly now: number;
  private readonly pending = new Map<string, Map<string, Pending>>();
  private readonly order: { table: string; rowId: string }[] = [];
  private readonly guards = new Map<string, number>();
  private singleTransaction = false;
  private readonly after: { run: () => Promise<void>; failure?: ApiError; first: boolean }[] = [];
  private readonly firstPart = new Set<string>();
  private stagingFirst = false;
  private moreFirst = false;
  private firstAlone = false;
  private firstPartChanged = false;
  private readonly queuedOnce = new Set<string>();
  // Committed reads, per table. Row rules ask the same membership questions for every row of a result.
  private readonly reads = new Map<string, Map<string, Promise<Row[] | Row | null>>>();

  constructor(store: Store, now = Date.now()) {
    this.store = store;
    this.now = now;
  }

  nowIso(plusSeconds = 0): string {
    return new Date(this.now + plusSeconds * 1000).toISOString();
  }

  /** Serializes writers of one scope. Call it before reading the state the rule depends on. */
  async guard(name: string): Promise<void> {
    const scope = name.length > 200 ? `h:${hashId(name)}` : name;
    if (this.guards.has(scope)) return;
    this.guards.set(scope, await this.store.latestGuard(scope));
    // Anything read before the guard may predate the writer it serializes against.
    this.reads.clear();
  }

  private cached<T extends Row[] | Row | null>(table: string, key: string, load: () => Promise<T>): Promise<T> {
    let t = this.reads.get(table);
    if (!t) this.reads.set(table, (t = new Map()));
    let hit = t.get(key) as Promise<T> | undefined;
    if (!hit) {
      hit = load();
      t.set(key, hit);
      hit.catch(() => t!.delete(key));
    }
    return hit.then((v) => structuredClone(v));
  }

  private committedList(spec: TableSpec, filters: readonly Filter[]): Promise<Row[]> {
    return this.cached(spec.name, `l:${JSON.stringify(filters)}`, () => this.store.list(spec, filters));
  }

  afterCommit(run: () => Promise<void>, failure?: ApiError): void {
    this.after.push({ run, failure, first: this.stagingFirst });
  }

  /** For work that reads the committed state itself, so once per operation covers every write in it. */
  afterCommitOnce(key: string, run: () => Promise<void>, failure?: ApiError): void {
    if (this.queuedOnce.has(key)) return;
    this.queuedOnce.add(key);
    this.afterCommit(run, failure);
  }

  /** For what must be gone or written before the rest of the operation, when one transaction cannot hold both. */
  async stageFirst(run: () => Promise<void>): Promise<void> {
    this.stagingFirst = true;
    try {
      await run();
    } finally {
      this.stagingFirst = false;
    }
  }

  /** How many more writes and guards the first part can take. */
  get roomInFirst(): number {
    return FIRST_PART_OPS - this.guards.size - this.firstPart.size;
  }

  get firstIsEmpty(): boolean {
    return this.firstPart.size === 0;
  }

  /** Not all of the first part fits: this commit takes what is staged of it, and the operation runs again for the rest. */
  leaveMoreForLater(): void {
    this.moreFirst = true;
  }

  /** What follows the first part's commit must have worked before the rest is written, also when one transaction could hold both. */
  sendFirstAlone(): void {
    this.firstAlone = true;
  }

  get hasMoreFirst(): boolean {
    return this.moreFirst;
  }

  /** Refuse a unit that would span multiple Appwrite transactions, before sending any writes. */
  requireSingleTransaction(): void {
    this.singleTransaction = true;
  }

  private table(name: string): Map<string, Pending> {
    let t = this.pending.get(name);
    if (!t) this.pending.set(name, (t = new Map()));
    return t;
  }

  async list(spec: TableSpec, filters: readonly Filter[], opts: ListOptions = {}): Promise<Row[]> {
    const overlay = this.pending.get(spec.name);
    const committed = await this.committedList(spec, filters);
    if (!overlay || overlay.size === 0) {
      const sorted = sortRows(spec, committed, opts.order ?? []);
      return opts.limit === undefined ? sorted : sorted.slice(0, opts.limit);
    }
    const out: Row[] = [];
    for (const r of committed) {
      if (!overlay.has(rowIdFor(spec, r))) out.push(r);
    }
    for (const p of overlay.values()) {
      if (p.row && matches(spec, p.row, filters)) out.push(structuredClone(p.row));
    }
    const sorted = sortRows(spec, out, opts.order ?? []);
    return opts.limit === undefined ? sorted : sorted.slice(0, opts.limit);
  }

  async get(spec: TableSpec, rowId: string): Promise<Row | null> {
    const p = this.pending.get(spec.name)?.get(rowId);
    if (p) return p.row ? structuredClone(p.row) : null;
    return this.cached(spec.name, `g:${rowId}`, () => this.store.get(spec, rowId));
  }

  async first(spec: TableSpec, filters: readonly Filter[]): Promise<Row | null> {
    return (await this.list(spec, filters, { limit: 1 }))[0] ?? null;
  }

  async exists(spec: TableSpec, filters: readonly Filter[]): Promise<boolean> {
    return (await this.first(spec, filters)) !== null;
  }

  /** For an update, `base` is the row as read; only the columns that differ from it are written. */
  stage(kind: 'create' | 'update' | 'delete', spec: TableSpec, row: Row, permissions?: string[], base?: Row): void {
    const rowId = rowIdFor(spec, row);
    const t = this.table(spec.name);
    const prev = t.get(rowId);
    let next: Pending;
    if (kind === 'delete') {
      // Deleting a row this operation created leaves nothing to write.
      next = prev?.kind === 'create' ? { kind: 'delete', spec, row: null, permissions: ['__drop__'] } : { kind: 'delete', spec, row: null };
    } else if (prev?.kind === 'create' || (prev?.kind === 'delete' && kind === 'create')) {
      next = { kind: prev.kind === 'delete' ? 'update' : 'create', spec, row: structuredClone(row), ...(permissions ? { permissions } : {}) };
    } else {
      next = { kind, spec, row: structuredClone(row), ...(permissions ?? prev?.permissions ? { permissions: permissions ?? prev?.permissions } : {}) };
      const firstBase = prev ? prev.base : base;
      if (kind === 'update' && firstBase) next.base = structuredClone(firstBase);
    }
    if (!prev) this.order.push({ table: spec.name, rowId });
    if (this.stagingFirst) this.firstPart.add(`${spec.name}/${rowId}`);
    else if (this.firstPart.has(`${spec.name}/${rowId}`)) this.firstPartChanged = true;
    t.set(rowId, next);
  }

  /** For a parent row: what belongs to it goes first, so a write that stops half way can still be found and finished by it. */
  writeLast(spec: TableSpec, row: Row): void {
    const rowId = rowIdFor(spec, row);
    let at = this.order.length - 1;
    while (at >= 0 && (this.order[at]!.table !== spec.name || this.order[at]!.rowId !== rowId)) at--;
    if (at >= 0 && at < this.order.length - 1) this.order.push(...this.order.splice(at, 1));
  }

  hasWrites(): boolean {
    return this.order.length > 0 || this.guards.size > 0;
  }

  /** Throws PartDone when it took only the first part. */
  async commit(): Promise<void> {
    const writes: Write[] = [];
    const first: Write[] = [];
    for (const { table, rowId } of this.order) {
      const p = this.pending.get(table)!.get(rowId)!;
      if (p.kind === 'delete' && p.permissions?.[0] === '__drop__') continue;
      let columns: string[] | undefined;
      if (p.kind === 'update' && p.base) {
        // A partial update keeps a concurrent writer's change to another column of the same row.
        columns = Object.keys(p.spec.columns).filter((c) => !same(p.base![c], p.row![c]));
        if (columns.length === 0) continue;
      }
      const write: Write = { kind: p.kind, spec: p.spec, rowId, row: p.row, ...(p.permissions ? { permissions: p.permissions } : {}), ...(columns ? { columns } : {}) };
      writes.push(write);
      if (this.firstPart.has(`${table}/${rowId}`)) first.push(write);
    }
    const tooMany = (ops: number) => ops + this.guards.size > MAX_TX_OPS;
    const inParts = this.moreFirst || (first.length > 0 && (this.firstAlone || tooMany(writes.length)));
    // Refused before the first part, so nothing changes when the rest could never follow it.
    const refused = inParts ? this.firstPartChanged || tooMany(writes.length - first.length) : tooMany(writes.length);
    if ((this.singleTransaction && refused) || (inParts && first.length === 0)) {
      throw new ApiError('54000', `This change exceeds the limit of ${MAX_TX_OPS} operations in one transaction.`, 413);
    }
    const sent = inParts ? first : writes;
    if (sent.length > 0 || this.guards.size > 0) await this.store.commit(sent, this.guards);
    // Attempt every notification. A required notification may fail after commit,
    // so report that separately and never replay the database writes.
    let failure: ApiError | undefined;
    await inBatches(this.after.filter((action) => action.first || !inParts), async (action) => {
      try {
        await action.run();
      } catch (e) {
        failure ??= action.failure;
        console.error('[api] after-commit step failed:', action.failure?.hint ?? (e instanceof Error ? e.message : e));
      }
    });
    if (inParts) throw new PartDone();
    if (failure) throw failure;
  }
}
