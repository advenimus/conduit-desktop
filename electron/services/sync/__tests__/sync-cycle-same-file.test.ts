// @vitest-environment node
// A cycle over the same bytes of S goes on from the file it already loaded. These are the ways that
// could lose or bring back data, each on real files with the real cycle.
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import type { SharedClass } from '../shared-file.js';
import { SyncEngine } from '../sync-engine.js';
import { currentEpochId, rowLife } from '../state-view.js';
import { TBL } from '../types.js';
import { CycleWorld, insert, loadVault, type CycleDev } from './cycle-fixtures.js';
import { editInPlace, entryReg, provisionalOf } from './replica-fixtures.js';

const EDITED = '2026-09-26T12:00:00.000Z';

let world: CycleWorld;
const engines: SyncEngine[] = [];

afterEach(async () => {
  for (const e of engines.splice(0)) await e.stop();
  expect(await world.dispose()).toEqual([]);
});

interface Counted {
  readonly a: CycleDev;
  readonly engine: SyncEngine;
  /** What each load of S gave, in order. */
  readonly loads: SharedClass[];
  readonly cycle: () => Promise<string>;
  /** Makes the engine expect the vault line `id` from now on. */
  readonly expectLineage: (id: string) => void;
}

/** What was loaded is used again, so nothing may change it: a write to it throws. */
function frozen<T>(value: T): T {
  if (typeof value !== 'object' || value === null || value instanceof Uint8Array || Object.isFrozen(value)) return value;
  if (value instanceof Map) {
    for (const v of value.values()) frozen(v);
    const refuse = (): never => {
      throw new Error('a loaded file was changed');
    };
    Object.assign(value, { set: refuse, delete: refuse, clear: refuse });
  }
  Object.values(value).forEach(frozen);
  return Object.freeze(value);
}

/** A vault whose S was read once, on an engine that tells when it loads S. */
async function readOnce(label: string): Promise<Counted> {
  world = new CycleWorld();
  const a = await world.solo(label);
  insert(a, ['kept', 'other']);
  expect((await a.engine.runCycle('local-edit')).kind).toBe('published');
  await a.engine.stop();
  const loads: SharedClass[] = [];
  const parts = a.engine.parts();
  const classify: typeof parts.shared.classify = (snapshot, expected) => {
    const cls = parts.shared.classify(snapshot, expected);
    loads.push(cls);
    return frozen(cls);
  };
  let lineageId = a.replica.lineageId;
  const replica = new Proxy(a.replica, {
    get(target, prop) {
      if (prop === 'lineageId') return lineageId;
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const engine = new SyncEngine({ ...parts, replica, shared: { ...parts.shared, classify } });
  engines.push(engine);
  const cycle = async (): Promise<string> => (await engine.runCycle('safety-poll')).kind;
  expect(await cycle()).toBe('up-to-date');
  return { a, engine, loads, cycle, expectLineage: (id) => (lineageId = id) };
}

function shared(a: CycleDev) {
  return loadVault(a.sharedPath, path.join(a.root, 'peek'));
}

function life(a: CycleDev, rowId: string): string {
  return rowLife(a.replica.state(), { tbl: TBL.entries, rowId });
}

/** The loaded content, let go of by the test itself. */
function onlyTheEngineHolds(loads: SharedClass[]): WeakRef<object> {
  const [cls] = loads.splice(0);
  if (cls.kind !== 'synced') throw new Error('the shared file was not loaded');
  return new WeakRef(cls.file.content);
}

function remove(a: CycleDev, id: string): void {
  a.wc.mutate((db) => db.prepare('DELETE FROM entries WHERE id = ?').run(id), {
    rows: [{ tbl: TBL.entries, rowId: id }],
    interactive: true,
  });
}

function nameInWorkingCopy(a: CycleDev, id: string): unknown {
  return provisionalOf(a.replica.state(), id, 'name')?.value;
}

function hostSiblings(a: CycleDev) {
  return entryReg(a.replica.state(), 'kept', 'host')?.sibs;
}

async function collected(ref: WeakRef<object>): Promise<boolean> {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc') as () => void;
  // A WeakRef keeps its target until the running job ends.
  await new Promise((resolve) => setImmediate(resolve));
  gc();
  return ref.deref() === undefined;
}

describe('a cycle over a shared file that did not change', () => {
  it('does not load the file again', async () => {
    const { loads, cycle } = await readOnce('same');
    expect(await cycle()).toBe('up-to-date');
    expect(await cycle()).toBe('up-to-date');
    expect(loads).toHaveLength(1);
  });

  it('forgets the loaded file when the engine stops, as a lock does', async () => {
    const { engine, loads } = await readOnce('stop');
    const content = onlyTheEngineHolds(loads);
    expect(await collected(content)).toBe(false);
    await engine.stop();
    expect(await collected(content)).toBe(true);
  });

  it('does not go on from the loaded file for another vault line', async () => {
    const { a, loads, cycle, expectLineage } = await readOnce('lineage');
    expectLineage('another-line');
    expect(await cycle()).toBe('paused');
    expect(loads.at(-1)).toEqual({ kind: 'foreign-other', lineageId: a.replica.lineageId, reason: 'lineage' });
  });

  it('loads an unreadable file again each time', async () => {
    const { a, loads, cycle } = await readOnce('unreadable');
    fs.truncateSync(a.sharedPath, 5000);
    expect([await cycle(), await cycle()]).toEqual(['unreadable', 'unreadable']);
    expect(loads.map((l) => l.kind)).toEqual(['synced', 'unreadable', 'unreadable']);
  });

  it('loads other bytes even when their size and time are the same', async () => {
    const { a, cycle } = await readOnce('same-stat');
    const before = fs.statSync(a.sharedPath);
    editInPlace(a.sharedPath, (db) => db.prepare(`UPDATE entries SET name = 'Server KEPT', updated_at = ? WHERE id = 'kept'`).run(EDITED));
    fs.utimesSync(a.sharedPath, before.atime, before.mtime);
    const after = fs.statSync(a.sharedPath);
    expect([after.size, Math.floor(after.mtimeMs)]).toEqual([before.size, Math.floor(before.mtimeMs)]);
    await cycle();
    expect(nameInWorkingCopy(a, 'kept')).toBe('Server KEPT');
  });

  it('publishes an entry deleted here and does not bring it back from the loaded file', async () => {
    const { a, cycle } = await readOnce('delete');
    remove(a, 'kept');
    expect(await cycle()).toBe('published');
    expect(life(a, 'kept')).toBe('dead');
    expect([...shared(a).content.entries.keys()]).toEqual(['other']);
    expect(await cycle()).toBe('up-to-date');
    expect(life(a, 'kept')).toBe('dead');
  });

  it('publishes an edit again when the drive puts the loaded file back over it', async () => {
    const { a, loads, cycle } = await readOnce('put-back');
    const older = fs.readFileSync(a.sharedPath);
    insert(a, ['later']);
    expect(await cycle()).toBe('published');
    fs.writeFileSync(a.sharedPath, older);
    expect(await cycle()).toBe('published');
    expect(loads).toHaveLength(1);
    expect(shared(a).content.entries.has('later')).toBe(true);
    expect(a.d.t.logger.messages('info').filter((m) => m.includes('no longer covers our last publish'))).toHaveLength(1);
  });

  it("takes an older app's edit once when publishing it fails and the same file is read again", async () => {
    const { a, loads, cycle } = await readOnce('legacy-twice');
    editInPlace(a.sharedPath, (db) => db.prepare(`UPDATE entries SET host = 'new.example.com', updated_at = ? WHERE id = 'kept'`).run(EDITED));
    insert(a, ['later']);
    a.d.t.fs.inject({ op: 'writeFileDurable', match: /\.~/, code: 'ENOSPC' });
    expect(await cycle()).toBe('error');
    const siblings = hostSiblings(a);
    expect(await cycle()).toBe('published');
    expect(loads).toHaveLength(2);
    expect(hostSiblings(a)).toEqual(siblings);
    expect(shared(a).content.entries.get('kept')?.host).toBe('new.example.com');
  });

  it('publishes a changed password and leaves nothing of an erased entry', async () => {
    const { a, cycle } = await readOnce('password');
    const oldEpoch = currentEpochId(shared(a).state);
    remove(a, 'kept');
    a.replica.changePassword('pw', 'pw2', true);
    expect(await cycle()).toBe('published');
    expect(await cycle()).toBe('up-to-date');
    expect(currentEpochId(shared(a).state)).not.toBe(oldEpoch);
    expect(fs.readFileSync(a.sharedPath).includes('Server kept')).toBe(false);
  });

  it('is not changed by the cycles that go on from it', async () => {
    const { a, loads, cycle } = await readOnce('unchanged');
    const asLoaded = shared(a);
    fs.writeFileSync(`${a.sharedPath}-wal`, '');
    remove(a, 'kept');
    insert(a, ['later']);
    expect(await cycle()).toBe('merged-not-published');
    expect(await cycle()).toBe('merged-not-published');
    expect(loads).toHaveLength(1);
    expect(loads[0]).toMatchObject({ kind: 'synced' });
    expect((loads[0] as Extract<SharedClass, { kind: 'synced' }>).file).toEqual(asLoaded);
  });
});
