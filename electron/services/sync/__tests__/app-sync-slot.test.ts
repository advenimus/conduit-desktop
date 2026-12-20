// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { OPEN_CANCELLED_MESSAGE } from '../../vault-session/open-errors.js';
import { OPEN_IN_PROGRESS_MESSAGE, VAULT_ALREADY_OPEN_MESSAGE, VaultSlots } from '../app-sync-slot.js';
import { MemoryLogger, flushAsync } from './host-fakes.js';

class FakeRuntime {
  readonly calls: string[] = [];
  soft = false;
  gate: Promise<void> = Promise.resolve();

  isSoftLocked(): boolean {
    return this.soft;
  }

  async lock(): Promise<void> {
    this.calls.push('lock:start');
    await this.gate;
    this.calls.push('lock:end');
  }

  async quit(): Promise<void> {
    this.calls.push('quit:start');
    await this.gate;
    this.calls.push('quit:end');
  }
}

interface Item {
  readonly name: string;
  readonly lineageId: string;
  readonly runtime: FakeRuntime;
}

function item(name: string, lineageId = `lineage-${name}`): Item {
  return { name, lineageId, runtime: new FakeRuntime() };
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const names = (slots: VaultSlots<Item>) => slots.list().map((i) => i.name);

describe('VaultSlots: several personal vaults at once', () => {
  it('opening a vault never closes another: A then B are both held', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const a = item('A');
    await slots.open(async () => a);
    await slots.open(async () => item('B'));
    expect(names(slots)).toEqual(['A', 'B']);
    expect(a.runtime.calls).toEqual([]);
    expect(slots.get('lineage-A')).toBe(a);
    expect(slots.isHeldOpen('lineage-A')).toBe(true);
    expect(slots.isHeldOpen('lineage-C')).toBe(false);
  });

  it('allows one open at a time', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const done = deferred<Item>();
    const first = slots.open(() => done.promise);
    expect(slots.isOpening()).toBe(true);
    await expect(slots.open(async () => item('B'))).rejects.toThrow(OPEN_IN_PROGRESS_MESSAGE);
    done.resolve(item('A'));
    await first;
    expect(slots.isOpening()).toBe(false);
    expect(names(slots)).toEqual(['A']);
  });

  it('never holds one vault twice: an open of a vault already open is closed again and refused, the first stays', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const first = item('A');
    await slots.open(async () => first);
    const copy = item('copy', 'lineage-A');
    await expect(slots.open(async () => copy)).rejects.toThrow(VAULT_ALREADY_OPEN_MESSAGE);
    expect(copy.runtime.calls).toEqual(['lock:start', 'lock:end']);
    expect(slots.get('lineage-A')).toBe(first);
  });

  it('a soft-locked vault is replaced by a re-open of the same vault, and kept when the re-open fails', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const displaced = item('A');
    await slots.open(async () => displaced);
    await slots.open(async () => item('B'));
    displaced.runtime.soft = true;
    expect(slots.isHeldOpen('lineage-A')).toBe(false);

    await expect(slots.open(async () => Promise.reject(new Error('Invalid master password')))).rejects.toThrow('Invalid master password');
    expect(slots.get('lineage-A')).toBe(displaced);

    await slots.open(async () => item('A2', 'lineage-A'));
    expect(slots.get('lineage-A')?.name).toBe('A2');
    expect(names(slots).sort()).toEqual(['A2', 'B']);
  });

  it('locking A only closes A; B stays open', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const a = item('A');
    const b = item('B');
    await slots.open(async () => a);
    await slots.open(async () => b);
    await slots.close('lineage-A', 'lock');
    expect(a.runtime.calls).toEqual(['lock:start', 'lock:end']);
    expect(b.runtime.calls).toEqual([]);
    expect(names(slots)).toEqual(['B']);
    await slots.close('lineage-A', 'lock');
    expect(a.runtime.calls).toEqual(['lock:start', 'lock:end']);
  });

  it('shares one close between concurrent locks of a vault, and a new open waits for it', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const a = item('A');
    const gate = deferred<void>();
    a.runtime.gate = gate.promise;
    await slots.open(async () => a);

    const lock1 = slots.close('lineage-A', 'lock');
    const lock2 = slots.close('lineage-A', 'lock');
    expect(slots.isBusy()).toBe(true);
    let reopened = false;
    const reopen = slots.open(async () => item('A2', 'lineage-A')).then(() => (reopened = true));
    await flushAsync();
    expect(reopened).toBe(false);

    gate.resolve();
    await Promise.all([lock1, lock2, reopen]);
    expect(a.runtime.calls).toEqual(['lock:start', 'lock:end']);
    expect(slots.get('lineage-A')?.name).toBe('A2');
  });

  it('closing all (lock every vault, quit) closes every vault at once and cancels an open in progress', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const a = item('A');
    const b = item('B');
    const gate = deferred<void>();
    a.runtime.gate = gate.promise;
    b.runtime.gate = gate.promise;
    await slots.open(async () => a);
    await slots.open(async () => b);
    const done = deferred<Item>();
    const c = item('C');
    const opening = slots.open(() => done.promise).catch((e: Error) => e);
    await flushAsync();

    const all = slots.closeAll('quit');
    await flushAsync();
    expect(a.runtime.calls).toEqual(['quit:start']);
    expect(b.runtime.calls).toEqual(['quit:start']);
    done.resolve(c);
    gate.resolve();
    await all;
    expect(((await opening) as Error).message).toBe(OPEN_CANCELLED_MESSAGE);
    expect(c.runtime.calls).toEqual(['quit:start', 'quit:end']);
    expect(slots.list()).toEqual([]);
    expect(slots.isBusy()).toBe(false);
  });

  it('a lock during an open cancels its waits, closes the result and fails the open', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const opened = item('A');
    const done = deferred<Item>();
    let cancelled = false;
    const open = slots.open(async () => {
      void slots.cancelRequested().then(() => (cancelled = true));
      return done.promise;
    });
    const openResult = open.catch((e: Error) => e);
    await flushAsync();
    expect(slots.isBusy()).toBe(true);

    let locked = false;
    const lock = slots.cancelOpen('lock').then(() => (locked = true));
    await flushAsync();
    expect(cancelled).toBe(true);
    expect(locked).toBe(false);

    done.resolve(opened);
    await lock;
    expect(((await openResult) as Error).message).toBe(OPEN_CANCELLED_MESSAGE);
    expect(opened.runtime.calls).toEqual(['lock:start', 'lock:end']);
    expect(slots.list()).toEqual([]);
    expect(slots.isBusy()).toBe(false);
  });

  it('a close that fails is logged and the vault still leaves the slot', async () => {
    const logger = new MemoryLogger();
    const slots = new VaultSlots<Item>(logger);
    const a = item('A');
    a.runtime.lock = async () => {
      throw new Error('publish failed');
    };
    await slots.open(async () => a);
    await expect(slots.close('lineage-A', 'lock')).resolves.toBeUndefined();
    expect(slots.list()).toEqual([]);
    expect(logger.messages('error').some((m) => m.includes('did not finish cleanly'))).toBe(true);
  });
});

describe('VaultSlots change notices', () => {
  it('tells the listener each vault that opened, was replaced or closed, and never a failed or cancelled open', async () => {
    const seen: string[] = [];
    const slots = new VaultSlots<Item>(new MemoryLogger(), (lineageId, current) => seen.push(`${lineageId}=${current?.name ?? 'closed'}`));
    const a = item('A');
    await slots.open(async () => a);
    await slots.open(async () => item('B'));
    a.runtime.soft = true;
    await expect(slots.open(async () => Promise.reject(new Error('Invalid master password')))).rejects.toThrow();
    await slots.open(async () => item('A2', 'lineage-A'));
    await expect(slots.open(async () => item('B2', 'lineage-B'))).rejects.toThrow(VAULT_ALREADY_OPEN_MESSAGE);
    await slots.close('lineage-B', 'lock');
    await slots.close('lineage-B', 'lock');

    const done = deferred<Item>();
    const cancelled = slots.open(() => done.promise).catch((e: Error) => e);
    const quit = slots.closeAll('quit');
    done.resolve(item('C'));
    await quit;
    await cancelled;

    expect(seen).toEqual(['lineage-A=A', 'lineage-B=B', 'lineage-A=A2', 'lineage-B=closed', 'lineage-A=closed']);
  });

  it('a listener that throws does not fail the open or the close, and is logged by error name', async () => {
    const logger = new MemoryLogger();
    const slots = new VaultSlots<Item>(logger, () => {
      throw new TypeError('boom');
    });
    await expect(slots.open(async () => item('A'))).resolves.toMatchObject({ name: 'A' });
    await expect(slots.close('lineage-A', 'lock')).resolves.toBeUndefined();
    expect(slots.isBusy()).toBe(false);
    expect(logger.entries.filter((e) => e.level === 'error')).toEqual([
      { level: 'error', message: '[sync] a slot change listener failed', meta: { name: 'TypeError' } },
      { level: 'error', message: '[sync] a slot change listener failed', meta: { name: 'TypeError' } },
    ]);
  });
});

describe('VaultSlots: opens and closes that overlap', () => {
  it('a cancel that already arrived answers at once; an open that ends releases whoever still waits', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const done = deferred<Item>();
    let early = false;
    const open = slots.open(async () => {
      void slots.cancelRequested().then(() => (early = true));
      return done.promise;
    });
    await flushAsync();
    expect(early).toBe(false);
    done.resolve(item('A'));
    await open;
    await flushAsync();
    expect(early).toBe(true);

    const again = deferred<Item>();
    const second = slots.open(() => again.promise).catch((e: Error) => e);
    await flushAsync();
    const cancel = slots.cancelOpen('lock');
    let late = false;
    void slots.cancelRequested().then(() => (late = true));
    await flushAsync();
    expect(late).toBe(true);
    again.resolve(item('B'));
    await cancel;
    expect(((await second) as Error).message).toBe(OPEN_CANCELLED_MESSAGE);
  });

  it('a lock that arrives while an open still waits for an earlier close fails it before it runs', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const a = item('A');
    const gate = deferred<void>();
    a.runtime.gate = gate.promise;
    await slots.open(async () => a);
    const closing = slots.close('lineage-A', 'lock');
    let ran = false;
    const open = slots.open(async () => {
      ran = true;
      return item('B');
    }).catch((e: Error) => e);
    const cancel = slots.cancelOpen('lock');
    gate.resolve();
    await Promise.all([closing, cancel]);
    expect(((await open) as Error).message).toBe(OPEN_CANCELLED_MESSAGE);
    expect(ran).toBe(false);
  });

  it('a quit during an open wins over a lock that arrives after it', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const done = deferred<Item>();
    const opened = item('A');
    const open = slots.open(() => done.promise).catch((e: Error) => e);
    await flushAsync();
    const quit = slots.cancelOpen('quit');
    const lock = slots.cancelOpen('lock');
    done.resolve(opened);
    await Promise.all([quit, lock, open]);
    expect(opened.runtime.calls).toEqual(['quit:start', 'quit:end']);
  });

  it('a second lock of a vault still closing waits until the first has finished', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const a = item('A');
    const gate = deferred<void>();
    a.runtime.gate = gate.promise;
    await slots.open(async () => a);
    void slots.close('lineage-A', 'lock');
    let second = false;
    const again = slots.close('lineage-A', 'lock').then(() => (second = true));
    await flushAsync();
    expect(second).toBe(false);
    gate.resolve();
    await again;
    expect(second).toBe(true);
  });

  it('a vault opened again after a soft lock goes to the end of the list, like any new open', async () => {
    const slots = new VaultSlots<Item>(new MemoryLogger());
    const a = item('A');
    await slots.open(async () => a);
    await slots.open(async () => item('B'));
    a.runtime.soft = true;
    await slots.open(async () => item('A2', 'lineage-A'));
    expect(slots.list().map((i) => i.name)).toEqual(['B', 'A2']);
  });

  it('a close that fails is logged with its kind and error name; a second open of an open vault is logged', async () => {
    const logger = new MemoryLogger();
    const slots = new VaultSlots<Item>(logger);
    const a = item('A');
    a.runtime.quit = async () => {
      throw new RangeError('stuck');
    };
    await slots.open(async () => a);
    await expect(slots.open(async () => item('copy', 'lineage-A'))).rejects.toThrow(VAULT_ALREADY_OPEN_MESSAGE);
    await slots.closeAll('quit');
    expect(logger.entries.filter((e) => e.level !== 'debug')).toEqual([
      { level: 'warn', message: '[sync] the vault opened is already open; closing the second copy', meta: undefined },
      { level: 'error', message: '[sync] quit did not finish cleanly', meta: { name: 'RangeError' } },
    ]);
  });
});
