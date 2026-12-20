// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { regKey, rowKey } from '../catalog.js';
import { loadFile, saveState } from '../state-store.js';
import { StateBuilder, getRegister } from '../state-view.js';
import { TBL, type RowKey, type SyncState } from '../types.js';
import { app, bytes, materializeRows, newState, openVault, pseudo, setRow, type TempVault } from './state-store-fixtures.js';
import { PERF_RUN } from './perf-budget.js';

const ENTRIES = 5000;
// Row counts do not depend on size, so the default check uses a tenth of the budget's vault.
const ROW_CHECK_ENTRIES = 500;
const FOLDERS = 50;
// Spec 13.3 budgets with generous headroom against CI noise.
const LOAD_BUDGET_MS = 150 * 3;
const DIFF_SAVE_BUDGET_MS = 20 * 3;
const FULL_SAVE_BUDGET_MS = 300 * 3;
// The changed entry's rows plus the version vector (32 today), at any vault size.
const DIFF_SAVE_MAX_ROW_CHANGES = 64;

const vaults: TempVault[] = [];
afterEach(() => {
  for (const v of vaults.splice(0)) v.close();
});

const entryId = (i: number) => `entry-${String(i).padStart(5, '0')}`;

function bigState(entries: number): { state: SyncState; live: RowKey[] } {
  const b = newState();
  const live: RowKey[] = [];
  for (let f = 0; f < FOLDERS; f++) {
    const id = `folder-${f}`;
    setRow(b, { tbl: TBL.folders, id, regs: { name: { sibs: [pseudo(0, `fn${f}`, `Folder ${f}`, { lt: f })] } } });
    live.push(rowKey(TBL.folders, id));
  }
  for (let i = 0; i < entries; i++) {
    const id = entryId(i);
    const g = (reg: string, value: string | number | Buffer) => ({ sibs: [pseudo(0, `${id}:${reg}`, value, { lt: i })] });
    setRow(b, {
      tbl: TBL.entries,
      id,
      regs: {
        name: g('name', `Server ${i}`),
        entry_type: g('entry_type', 'ssh'),
        container: g('container', `f:folder-${i % FOLDERS}`),
        host: g('host', `host-${i}.example.com`),
        port: g('port', 22),
        username: g('username', 'admin'),
        password: g('password', bytes(`pw${i}`)),
        'config.theme': g('config.theme', '"dark"'),
        'tag:prod': g('tag:prod', 1),
        created_at: g('created_at', '2025-01-01T00:00:00.000Z'),
      },
    });
    live.push(rowKey(TBL.entries, id));
  }
  return { state: b.build(), live };
}

const totalChanges = (v: TempVault): number => (v.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;

function timed<T>(f: () => T): { result: T; ms: number } {
  const t0 = performance.now();
  const result = f();
  return { result, ms: performance.now() - t0 };
}

/** Full save, load, then a diff save of one changed register, each timed and counted in SQLite row changes. */
function saveLoadDiffSave(entries: number) {
  const v = openVault();
  vaults.push(v);
  const { state, live } = bigState(entries);
  const m = materializeRows(state, live);

  const before = totalChanges(v);
  const full = timed(() => saveState(v.db, { state, plan: m.plan, cache: m.cache, baseline: null }));
  const fullRows = totalChanges(v) - before;
  const load = timed(() => loadFile(v.db));
  const loaded = load.result;

  const changed = entryId(entries / 2);
  const key = regKey(TBL.entries, changed, 'host');
  const b = new StateBuilder(loaded.state);
  b.setRegister({ ...getRegister(loaded.state, key)!, sibs: [app(1, 10_000, 'moved.example.com')] });
  b.joinVv(1, { ms: 10_000, c: 0 });
  const next = b.build();
  const cache = new Map(loaded.cache);
  cache.set(`1:${changed}`, { materialized: false, rawHash: null });
  const beforeDiff = totalChanges(v);
  const diff = timed(() => saveState(v.db, { state: next, plan: null, cache, baseline: loaded }));
  const diffRows = totalChanges(v) - beforeDiff;

  return { v, state, loaded, key, fullRows, diffRows, fullMs: full.ms, loadMs: load.ms, diffMs: diff.ms };
}

describe('state-store performance (13.3)', () => {
  it(`loads ${ROW_CHECK_ENTRIES} entries intact, and a diff save rewrites only the changed row`, () => {
    const { v, state, loaded, key, fullRows, diffRows } = saveLoadDiffSave(ROW_CHECK_ENTRIES);
    expect(loaded.state).toEqual(state);
    expect(fullRows).toBeGreaterThan(ROW_CHECK_ENTRIES * 10);
    expect(diffRows).toBeLessThanOrEqual(DIFF_SAVE_MAX_ROW_CHANGES);
    expect(getRegister(loadFile(v.db).state, key)?.sibs[0].value).toBe('moved.example.com');
  });

  // Wall-clock budgets only mean something on a quiet machine: run them alone with `npm run test:perf`.
  it.runIf(PERF_RUN)(`loads and diff-saves ${ENTRIES} entries within budget`, () => {
    const { fullMs, loadMs, diffMs } = saveLoadDiffSave(ENTRIES);
    console.info(`[perf] full save ${fullMs.toFixed(1)} ms, load ${loadMs.toFixed(1)} ms, diff save ${diffMs.toFixed(1)} ms`);
    expect(loadMs).toBeLessThan(LOAD_BUDGET_MS);
    expect(diffMs).toBeLessThan(DIFF_SAVE_BUDGET_MS);
    expect(fullMs).toBeLessThan(FULL_SAVE_BUDGET_MS);
  });
});
