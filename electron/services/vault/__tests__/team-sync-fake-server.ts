// An in-memory stand-in for the three team vault tables and the versioned entry RPC, answering the
// way ConduitDb does: never throwing, a lost link as { error: { code: 'NETWORK' } }. Its clock is its
// own (`serverNow`), so tests can skew it from the device's. `rows` changes feed `onChange`, the way
// Realtime would deliver them.

type Row = Record<string, unknown>;
type Filter = { column: string; op: 'eq' | 'is' | 'not-is'; value: unknown };
export type ServerChange = { kind: 'INSERT' | 'UPDATE'; table: string; row: Row };

const NETWORK = { message: 'fetch failed', code: 'NETWORK', details: null, hint: null };
const STALE = { message: 'wrong key version', code: '40001', details: null, hint: 'vault_key_stale' };

export class FakeTeamServer {
  readonly tables = new Map<string, Map<string, Row>>([
    ['vault_entries', new Map()],
    ['vault_folders', new Map()],
    ['vault_password_history', new Map()],
  ]);
  offline = false;
  keyVersion = 1;
  /** Row ids whose writes the server refuses, as for a member without edit rights. */
  readonly refused = new Set<string>();
  serverNow: () => string = () => new Date().toISOString();
  onChange: ((c: ServerChange) => void) | null = null;
  calls: { table: string; op: string; payload?: Row; keyVersion?: number }[] = [];
  /** Runs once, after the next entry write is stored (a stand-in for something happening mid-batch). */
  afterNextWrite: (() => void) | null = null;

  live(table: string): Row[] {
    return [...this.tables.get(table)!.values()].filter((r) => r.deleted_at === null || r.deleted_at === undefined);
  }

  get(table: string, id: string): Row | undefined {
    return this.tables.get(table)!.get(id);
  }

  /** A write by another device: no network involved. */
  put(table: string, row: Row): Row {
    const t = this.tables.get(table)!;
    const prev = t.get(row.id as string);
    const next = { deleted_at: null, ...(prev ?? {}), ...row };
    t.set(row.id as string, next);
    this.onChange?.({ kind: prev ? 'UPDATE' : 'INSERT', table, row: { ...next } });
    return next;
  }

  db() {
    return {
      rpc: async (name: string, a: Row) => {
        if (this.offline) return { data: null, error: NETWORK };
        if (name !== 'upsert_vault_entry_versioned') throw new Error(`unexpected rpc ${name}`);
        this.calls.push({ table: 'vault_entries', op: 'rpc', payload: a });
        if ((a.p_key_version ?? 1) !== this.keyVersion) return { data: null, error: STALE };
        const link = a.p_credential_id;
        if (typeof link === 'string' && this.get('vault_entries', link)?.vault_id !== a.p_vault_id) {
          return { data: null, error: { message: 'violates foreign key constraint', code: '23503', details: null, hint: null } };
        }
        if (this.refused.has(a.p_id as string)) {
          return { data: null, error: { message: 'not allowed to edit this vault', code: '42501', details: null, hint: null } };
        }
        const prev = this.get('vault_entries', a.p_id as string);
        const fields: Row = {};
        for (const [k, v] of Object.entries(a)) {
          if (k === 'p_expected_version' || k === 'p_updated_by' || k === 'p_key_version') continue;
          if (v !== undefined) fields[k.slice(2)] = v;
        }
        this.put('vault_entries', {
          ...fields,
          updated_by: a.p_updated_by,
          updated_at: this.serverNow(),
          version: Number(prev?.version ?? 0) + 1,
        });
        const after = this.afterNextWrite;
        this.afterNextWrite = null;
        after?.();
        return { data: [{ success: true, current_version: Number(prev?.version ?? 0) + 1 }], error: null };
      },
      from: (table: string) => new FakeQuery(this, table),
    };
  }
}

class FakeQuery {
  private op: 'select' | 'update' | 'upsert' = 'select';
  private payload: Row = {};
  private filters: Filter[] = [];
  private version?: number;

  constructor(private server: FakeTeamServer, private table: string) {}

  select(): this { return this; }
  keyVersion(version: number): this { this.version = version; return this; }
  single(): this { return this; }
  maybeSingle(): this { return this; }
  update(p: Row): this { this.op = 'update'; this.payload = p; return this; }
  upsert(p: Row): this { this.op = 'upsert'; this.payload = p; return this; }
  eq(column: string, value: unknown): this { this.filters.push({ column, op: 'eq', value }); return this; }
  in(column: string, values: unknown[]): this { this.filters.push({ column, op: 'eq', value: values[0] }); return this; }
  is(column: string, value: unknown): this { this.filters.push({ column, op: 'is', value }); return this; }
  not(column: string, _op: string, value: unknown): this { this.filters.push({ column, op: 'not-is', value }); return this; }

  then<T>(resolve: (r: { data: unknown; error: unknown }) => T, reject?: (e: unknown) => T): Promise<T> {
    return Promise.resolve().then(() => this.run()).then(resolve, reject);
  }

  private matches(r: Row): boolean {
    return this.filters.every((f) => {
      const v = r[f.column] ?? null;
      if (f.op === 'eq') return v === f.value;
      if (f.op === 'is') return v === f.value;
      return v !== f.value;
    });
  }

  private run(): { data: unknown; error: unknown } {
    if (this.server.offline) return { data: null, error: NETWORK };
    if (this.table === 'team_vault_members') {
      const id = this.filters.find((f) => f.column === 'team_vault_id')?.value;
      const user = this.filters.find((f) => f.column === 'user_id')?.value;
      return { data: { team_vault_id: id, user_id: user, team_vaults: { id, key_version: this.server.keyVersion } }, error: null };
    }
    const rows = [...this.server.tables.get(this.table)!.values()];
    if (this.op === 'select') return { data: rows.filter((r) => this.matches(r)).map((r) => ({ ...r })), error: null };
    this.server.calls.push({ table: this.table, op: this.op, payload: this.payload, keyVersion: this.version });
    if (this.table !== 'vault_folders' && (this.version ?? 1) !== this.server.keyVersion) return { data: null, error: STALE };
    if (this.op === 'upsert') {
      this.server.put(this.table, this.payload);
      return { data: null, error: null };
    }
    const targets = rows.filter((x) => this.matches(x) && !this.server.refused.has(x.id as string));
    for (const r of targets) this.server.put(this.table, { ...r, ...this.payload });
    return { data: targets.map(({ id }) => ({ id })), error: null };
  }
}
