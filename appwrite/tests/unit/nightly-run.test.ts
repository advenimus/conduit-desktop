import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deps } from '../../src/api/handler.ts';
import { nightlyRun } from '../../src/runtime/housekeeping.ts';
import { u, World } from './harness.ts';

const DAY = 86_400_000;

let w: World;
let logged: string[];
let events: Record<string, string | number>[];
let clock: number;

const deps = (): Deps => ({ store: w.store, files: w.files, directory: w.directory, effects: w.fx, now: () => clock });
const noGuards = { listRows: async () => ({ total: 0, rows: [] }), deleteRows: async () => ({ total: 0, rows: [] }) };
const noFiles = { listFiles: async () => ({ total: 0, files: [] }) };
const run = (db: object = noGuards, storage: object = noFiles) => nightlyRun(deps(), db as never, storage as never, { log: (event) => void events.push(event), warn: vi.fn() });

beforeEach(async () => {
  w = await World.create();
  await w.mkUser('member', 'free');
  // Accounts from before the move of October 2026 are left alone, so the test runs after it.
  w.clock = clock = Date.parse('2026-12-23T10:00:00Z');
  logged = [];
  events = [];
  vi.spyOn(console, 'error').mockImplementation((...args) => void logged.push(args.map(String).join(' ')));
  w.users.set(u('newer'), 'newer@plan.test');
  w.made.set(u('newer'), w.clock - 20 * DAY);
});

afterEach(() => vi.restoreAllMocks());

/** More old rows than one night can delete, where every call takes a second. */
const endlessGuards = () => ({
  listRows: async () => {
    clock += 1_000;
    return { total: 0, rows: [{ $createdAt: new Date(w.clock - 2 * DAY).toISOString(), scope: 'vault-acct:busy', rev: 1_000_000 }] };
  },
  deleteRows: vi.fn(async () => {
    clock += 1_000;
    return { total: 1_000, rows: [] };
  }),
});

describe('the daily run', () => {
  it('counts every job in one answer', async () => {
    const all = { pending_deletions: 0, guards: 0, guards_done: 1, profiles_made: 1, live_access: 0, orphan_files: 0, orphan_files_done: 1 };
    expect(await run()).toMatchObject(all);
    expect(events).toEqual([expect.objectContaining({ event: 'nightly', ms: 0, ...all })]);
    expect(logged).toEqual([]);
  });

  it('leaves time for the other jobs when there are too many old guards for one night, and says so', async () => {
    const db = endlessGuards();
    const counts = await run(db);
    expect(counts.guards).toBeGreaterThan(5_000);
    expect(counts).toMatchObject({ guards_done: 0, profiles_made: 1, orphan_files: 0 });
    expect(clock - w.clock).toBeLessThan(15_000);
  });

  it('does the other jobs when the guards cannot be read, and the other way round', async () => {
    const broken = async () => {
      throw new Error('no answer');
    };
    expect(await run({ ...noGuards, listRows: broken })).toMatchObject({ jobs_failed: 1, profiles_made: 1, orphan_files: 0 });
    expect(await run(noGuards, { ...noFiles, listFiles: broken })).toMatchObject({ jobs_failed: 1, guards: 0 });
    vi.spyOn(w.directory, 'openSince').mockImplementation(broken);
    expect(await run({ ...noGuards, listRows: broken }), 'both are counted').toMatchObject({ jobs_failed: 2 });
  });

  it('keeps a file that has a row', async () => {
    const old = new Date(w.clock - DAY).toISOString();
    const deleted = vi.spyOn(w.files, 'delete').mockResolvedValue();
    vi.spyOn(w.store, 'list').mockImplementation(async (spec) => (spec.name === 'cloud_files' ? [{ file_id: 'kept' }] : []));
    const listFiles = async ({ bucketId }: { bucketId: string }) => ({ files: bucketId === 'vaults' ? [{ $id: 'kept', $createdAt: old }, { $id: 'lost', $createdAt: old }] : [] });
    expect(await run(noGuards, { listFiles })).toMatchObject({ orphan_files: 1 });
    expect(deleted).toHaveBeenCalledExactlyOnceWith('vaults', 'lost');
  });

  it('counts the time of every job from its own start, so a slow one leaves the rest for the next night', async () => {
    const slow = { ...noGuards, listRows: async () => ((clock += 15_000), { total: 0, rows: [] }) };
    expect(await run(slow), 'no account after 14 seconds').toMatchObject({ profiles_made: 0, profiles_not_made: 1, orphan_files: 0 });
    clock = w.clock;
    const files = Array.from({ length: 100 }, (_, i) => ({ $id: `f${i}`, $createdAt: new Date(w.clock - DAY).toISOString() }));
    const deleted = vi.spyOn(w.files, 'delete').mockImplementation(async () => void (clock += 1_000));
    expect(await run(noGuards, { listFiles: async () => ({ files }) }), 'no file after 24 seconds').toMatchObject({ orphan_files: 24, orphan_files_done: 0 });
    expect(deleted).toHaveBeenCalledTimes(24);
  });

  it('goes on when a clean-up of old rows fails, for example because another run was first', async () => {
    const list = w.store.list.bind(w.store);
    vi.spyOn(w.store, 'list').mockImplementation(async (spec, filters, opts) => {
      if (spec.name === 'rate_limits') throw new Error('no answer');
      return list(spec, filters, opts);
    });
    expect(await run()).toMatchObject({ jobs_failed: 1, profiles_made: 1, orphan_files: 0 });
    expect(logged.join()).toContain('clean-up of rate_limits not done');
  });
});
