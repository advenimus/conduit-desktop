// An in-memory stand-in for the ConduitDb tables the team key code reads and writes (team vaults,
// members, key wraps, identity keys, device requests), answering the way ConduitDb does. Every write
// is recorded in `writes`, so a test can say what was (and was not) sent to the server.

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;

export interface FakeWrite {
  readonly table: string;
  readonly op: 'insert' | 'update' | 'upsert' | 'delete';
  readonly payload?: Row;
}

export class FakeKeysDb {
  readonly tables = new Map<string, Row[]>();
  readonly writes: FakeWrite[] = [];
  readonly rpcs = new Map<string, (args: Row) => unknown>();
  /** Set to answer every table call as a server that cannot be reached. */
  failure: { code: string; message: string } | null = null;
  /** Runs once, right before the next write: another device's change that lands first. */
  beforeWrite: (() => void) | null = null;
  /** Changes the row an insert answers with. */
  answerAs: ((row: Row) => Row) | null = null;
  private nextId = 1;

  rows(table: string): Row[] {
    if (!this.tables.has(table)) this.tables.set(table, []);
    return this.tables.get(table)!;
  }

  add(table: string, row: Row): Row {
    const full = { id: `${table}-${this.nextId++}`, created_at: new Date().toISOString(), ...row };
    this.rows(table).push(full);
    return full;
  }

  inserts(table: string): Row[] {
    return this.writes.filter((w) => w.table === table && (w.op === 'insert' || w.op === 'upsert')).map((w) => w.payload!);
  }

  db() {
    return {
      from: (table: string) => new FakeKeysQuery(this, table),
      rpc: async (name: string, args: Row) => {
        const fn = this.rpcs.get(name);
        return fn ? { data: fn(args), error: null } : { data: null, error: { code: 'PGRST202', message: `no rpc ${name}` } };
      },
    };
  }
}

class FakeKeysQuery {
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private payload: Row = {};
  private filters: Filter[] = [];
  private one = false;
  private optional = false;
  private max: number | null = null;

  constructor(private readonly db: FakeKeysDb, private readonly table: string) {}

  select(): this { return this; }
  insert(p: Row): this { this.op = 'insert'; this.payload = p; return this; }
  update(p: Row): this { this.op = 'update'; this.payload = p; return this; }
  upsert(p: Row): this { this.op = 'upsert'; this.payload = p; return this; }
  delete(): this { this.op = 'delete'; return this; }
  eq(c: string, v: unknown): this { this.filters.push((r) => r[c] === v); return this; }
  neq(c: string, v: unknown): this { this.filters.push((r) => r[c] !== v); return this; }
  gt(c: string, v: unknown): this { this.filters.push((r) => String(r[c]) > String(v)); return this; }
  in(c: string, vs: unknown[]): this { this.filters.push((r) => vs.includes(r[c])); return this; }
  order(): this { return this; }
  limit(n: number): this { this.max = n; return this; }
  single(): this { this.one = true; return this; }
  maybeSingle(): this { this.one = this.optional = true; return this; }

  then<T>(resolve: (r: { data: unknown; error: unknown; count?: number }) => T, reject?: (e: unknown) => T): Promise<T> {
    return Promise.resolve().then(() => this.run()).then(resolve, reject);
  }

  private matching(): Row[] {
    return this.db.rows(this.table).filter((r) => this.filters.every((f) => f(r)));
  }

  private answer(rows: Row[]): { data: unknown; error: unknown } {
    const limited = this.max === null ? rows : rows.slice(0, this.max);
    if (this.optional && limited.length === 0) return { data: null, error: null };
    if (!this.one) return { data: limited.map((r) => ({ ...r })), error: null };
    return limited.length === 1 ? { data: { ...limited[0] }, error: null } : { data: null, error: { message: 'not one row', code: 'PGRST116' } };
  }

  private run(): { data: unknown; error: unknown } {
    if (this.db.failure) return { data: null, error: this.db.failure };
    if (this.op === 'select') return this.answer(this.matching());
    const first = this.db.beforeWrite;
    this.db.beforeWrite = null;
    first?.();
    this.db.writes.push({ table: this.table, op: this.op, payload: this.payload });
    if (this.op === 'insert' || this.op === 'upsert') {
      const added = this.db.add(this.table, this.payload);
      return this.answer([this.db.answerAs?.(added) ?? added]);
    }
    if (this.op === 'update') {
      const changed = this.matching();
      for (const r of changed) Object.assign(r, this.payload);
      return this.one ? this.answer(changed) : { data: null, error: null };
    }
    const gone = new Set(this.matching());
    this.db.tables.set(this.table, this.db.rows(this.table).filter((r) => !gone.has(r)));
    return this.one ? this.answer([...gone]) : { data: null, error: null };
  }
}
