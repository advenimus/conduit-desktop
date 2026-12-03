// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { OPEN_CANCELLED_MESSAGE } from '../../vault-session/open-errors.js';
import { PersonalVaults } from '../app-sync-vaults.js';
import { FakeClock, MemoryLogger, flushAsync } from './host-fakes.js';

class FakeVault {
  locked = false;
  constructor(readonly name: string) {}
  lock(): void {
    this.locked = true;
  }
}

class FakeRuntime {
  readonly calls: string[] = [];
  soft = false;
  gate: Promise<void> = Promise.resolve();
  isSoftLocked(): boolean {
    return this.soft;
  }
  async lock(): Promise<void> {
    this.calls.push('lock');
    await this.gate;
  }
  async quit(): Promise<void> {
    this.calls.push('quit');
    await this.gate;
  }
}

interface Opened {
  readonly lineageId: string;
  readonly runtime: FakeRuntime;
}

const opened = (lineageId: string): Opened => ({ lineageId, runtime: new FakeRuntime() });

function setup() {
  const clock = new FakeClock();
  const changes: string[] = [];
  const logger = new MemoryLogger();
  const vaults = new PersonalVaults<FakeVault, Opened>(logger, clock, (id, held) => changes.push(`${id}=${held?.vault.name ?? 'closed'}`));
  return { clock, changes, vaults, logger };
}

function never<T>(): Promise<T> {
  return new Promise<T>(() => undefined);
}

describe('PersonalVaults', () => {
  it('holds each opened vault with its file and vault object; the selected one is found by its vault object', async () => {
    const { vaults, changes } = setup();
    const a = new FakeVault('A');
    const b = new FakeVault('B');
    await vaults.open(a, '/v/A.conduit', async () => opened('L-A'));
    await vaults.open(b, '/v/B.conduit', async () => opened('L-B'));
    expect(vaults.selected(a)?.lineageId).toBe('L-A');
    expect(vaults.selected(b)?.path).toBe('/v/B.conduit');
    expect(vaults.selected(new FakeVault('C'))).toBeNull();
    expect(vaults.forPath('/v/A.conduit')?.vault).toBe(a);
    expect(vaults.forPath('/v/./B.conduit')?.vault).toBe(b);
    expect(vaults.forPath('/v/C.conduit')).toBeNull();
    expect(vaults.list().map((h) => h.lineageId)).toEqual(['L-A', 'L-B']);
    expect(changes).toEqual(['L-A=A', 'L-B=B']);
  });

  it('locking the selected vault closes only it and locks its vault object; the other stays open', async () => {
    const { vaults } = setup();
    const a = new FakeVault('A');
    const b = new FakeVault('B');
    const oa = opened('L-A');
    const ob = opened('L-B');
    await vaults.open(a, '/v/A.conduit', async () => oa);
    await vaults.open(b, '/v/B.conduit', async () => ob);
    await vaults.lockSelected(a);
    expect(oa.runtime.calls).toEqual(['lock']);
    expect(a.locked).toBe(true);
    expect(ob.runtime.calls).toEqual([]);
    expect(b.locked).toBe(false);
    expect(vaults.list().map((h) => h.lineageId)).toEqual(['L-B']);
  });

  it('locking the selected vault while it is still opening cancels that open, and leaves the others', async () => {
    const { vaults } = setup();
    const b = new FakeVault('B');
    const ob = opened('L-B');
    await vaults.open(b, '/v/B.conduit', async () => ob);
    const a = new FakeVault('A');
    let finish!: (o: Opened) => void;
    const opening = vaults.open(a, '/v/A.conduit', () => new Promise<Opened>((r) => (finish = r))).catch((e: Error) => e);
    await flushAsync();
    const lock = vaults.lockSelected(a);
    const oa = opened('L-A');
    finish(oa);
    await lock;
    expect(((await opening) as Error).message).toBe(OPEN_CANCELLED_MESSAGE);
    expect(oa.runtime.calls).toEqual(['lock']);
    expect(ob.runtime.calls).toEqual([]);
  });

  it('locking one vault by lineage leaves the others', async () => {
    const { vaults } = setup();
    const a = new FakeVault('A');
    const ob = opened('L-B');
    await vaults.open(a, '/v/A.conduit', async () => opened('L-A'));
    await vaults.open(new FakeVault('B'), '/v/B.conduit', async () => ob);
    await vaults.lock('L-A');
    expect(a.locked).toBe(true);
    expect(vaults.list().map((h) => h.lineageId)).toEqual(['L-B']);
    expect(ob.runtime.calls).toEqual([]);
  });

  it('locking every vault closes all of them and locks every vault object', async () => {
    const { vaults } = setup();
    const a = new FakeVault('A');
    const b = new FakeVault('B');
    await vaults.open(a, '/v/A.conduit', async () => opened('L-A'));
    await vaults.open(b, '/v/B.conduit', async () => opened('L-B'));
    await vaults.lockAll();
    expect([a.locked, b.locked]).toEqual([true, true]);
    expect(vaults.list()).toEqual([]);
    expect(vaults.isBusy()).toBe(false);
  });

  it('quit with five vaults open closes them all within one total budget, not one budget per vault', async () => {
    const { vaults, clock } = setup();
    const runtimes: FakeRuntime[] = [];
    for (const n of [1, 2, 3, 4, 5]) {
      const o = opened(`L-${n}`);
      o.runtime.gate = n === 5 ? never() : Promise.resolve();
      runtimes.push(o.runtime);
      await vaults.open(new FakeVault(`V${n}`), `/v/${n}.conduit`, async () => o);
    }
    let result: string | null = null;
    const quit = vaults.quit(6_000).then((r) => (result = r));
    await flushAsync();
    expect(runtimes.map((r) => r.calls)).toEqual([['quit'], ['quit'], ['quit'], ['quit'], ['quit']]);
    await clock.advance(5_999);
    expect(result).toBeNull();
    await clock.advance(1);
    await quit;
    expect(result).toBe('cap');
  });

  it('answers for the vaults it holds: by lineage, held open or not, opening, and a lock of a vault not held does nothing', async () => {
    const { vaults } = setup();
    const a = new FakeVault('A');
    const oa = opened('L-A');
    let finish!: (o: Opened) => void;
    const opening = vaults.open(a, '/v/A.conduit', () => new Promise<Opened>((r) => (finish = r)));
    await flushAsync();
    expect(vaults.isOpening()).toBe(true);
    let cancelled = false;
    void vaults.cancelRequested().then(() => (cancelled = true));
    finish(oa);
    await opening;
    await flushAsync();
    expect(cancelled).toBe(true);
    expect(vaults.isOpening()).toBe(false);
    expect(vaults.get('L-A')?.opened).toBe(oa);
    expect(vaults.get('L-B')).toBeNull();
    expect(vaults.isHeldOpen('L-A')).toBe(true);
    oa.runtime.soft = true;
    expect(vaults.isHeldOpen('L-A')).toBe(false);
    await expect(vaults.lock('L-B')).resolves.toBeUndefined();
    expect(a.locked).toBe(false);
  });

  it('locking the selected vault does not cancel an open into another vault', async () => {
    const { vaults } = setup();
    const a = new FakeVault('A');
    const c = new FakeVault('C');
    const oc = opened('L-C');
    oc.runtime.gate = never();
    await vaults.open(a, '/v/A.conduit', async () => opened('L-A'));
    await vaults.open(c, '/v/C.conduit', async () => oc);
    void vaults.lock('L-C');
    const b = new FakeVault('B');
    let ran = false;
    void vaults.open(b, '/v/B.conduit', async () => {
      ran = true;
      return opened('L-B');
    });
    await vaults.lockSelected(a);
    expect(a.locked).toBe(true);
    expect(vaults.isOpening()).toBe(true);
    expect(ran).toBe(false);
  });

  it('quit closes with quit, not lock; a vault object that fails to lock is logged by error name', async () => {
    const { vaults, logger } = setup();
    const a = new FakeVault('A');
    a.lock = () => {
      throw new TypeError('gone');
    };
    const oa = opened('L-A');
    await vaults.open(a, '/v/A.conduit', async () => oa);
    expect(await vaults.quit(6_000)).toBe('done');
    expect(oa.runtime.calls).toEqual(['quit']);
    await vaults.open(a, '/v/A.conduit', async () => opened('L-A'));
    await vaults.lockAll();
    expect(logger.entries.filter((e) => e.level === 'error')).toEqual([{ level: 'error', message: '[sync] locking a closed vault failed', meta: { name: 'TypeError' } }]);
  });

  it('a failed open locks the vault object it opened into, never one an open vault still uses', async () => {
    const { vaults } = setup();
    const a = new FakeVault('A');
    const oa = opened('L-A');
    await vaults.open(new FakeVault('B'), '/v/B.conduit', async () => opened('L-B'));
    await vaults.open(a, '/v/A.conduit', async () => oa);
    const b = new FakeVault('B');
    await expect(vaults.open(b, '/v/B.conduit', async () => Promise.reject(new Error('Invalid master password')))).rejects.toThrow();
    expect(b.locked).toBe(true);
    oa.runtime.soft = true;
    await expect(vaults.open(a, '/v/A.conduit', async () => Promise.reject(new Error('Invalid master password')))).rejects.toThrow();
    expect(a.locked).toBe(false);
    expect(vaults.selected(a)?.opened).toBe(oa);
  });

  it('quit that finishes in time says so, and quit with nothing open returns at once', async () => {
    const { vaults } = setup();
    expect(await vaults.quit(6_000)).toBe('done');
    await vaults.open(new FakeVault('A'), '/v/A.conduit', async () => opened('L-A'));
    expect(await vaults.quit(6_000)).toBe('done');
    expect(vaults.list()).toEqual([]);
  });
});
