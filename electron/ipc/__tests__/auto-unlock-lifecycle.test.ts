// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from './sync-fakes.js';
import {
  afterOwnCopy,
  afterRelease,
  forgetAll,
  resealAfterPasswordChange,
  savedUnlockAt,
  watchAccountChange,
  type AutoUnlockEvent,
  type LifecycleDeps,
} from '../auto-unlock-lifecycle.js';
import type { AutoUnlockStore, SealResult } from '../../services/vault/auto-unlock-store.js';
import type { StoredStartup } from '../startup-plan.js';

const WORK = '/v/Work.conduit';

function fakeStore(): AutoUnlockStore & { entries: Map<string, { password: string; userId: string | null }>; sealResult: SealResult } {
  const entries = new Map<string, { password: string; userId: string | null }>();
  const s = {
    entries,
    sealResult: { ok: true } as SealResult,
    status: async () => ({ usable: true, reason: 'ok' as const, backend: 'keychain', storeName: 'system keychain' }),
    dir: () => '/x',
    sealPassword: async (lineageId: string, userId: string | null, password: string, keep: readonly string[] = []) => {
      if (!s.sealResult.ok) {
        entries.clear();
        return s.sealResult;
      }
      for (const k of [...entries.keys()]) if (!keep.includes(k)) entries.delete(k);
      entries.set(lineageId, { password, userId });
      return s.sealResult;
    },
    readPassword: async () => ({ kind: 'missing' as const }),
    hasEntry: (l: string) => entries.has(l),
    removeEntry: (l: string) => entries.delete(l),
    removeAll: () => {
      const n = entries.size;
      entries.clear();
      return n;
    },
    removeAllExcept: () => 0,
    removeExposed: () => 0,
  };
  return s;
}

let store: ReturnType<typeof fakeStore>;
let startup: StoredStartup;
let events: AutoUnlockEvent[];
let user: string | null;
let lineage: string | null;
/** The open vault whose password changed: its file and the lineage it is open under. */
const OPEN_WORK = { path: WORK, lineageId: 'L-open' };

function deps(): LifecycleDeps {
  return {
    store,
    readStartup: () => startup,
    writeStartup: (next) => {
      startup = next;
    },
    notify: (e) => events.push(e),
    lineageForPath: async () => lineage,
    userId: () => user,
  };
}

beforeEach(() => {
  silenceConsole();
  store = fakeStore();
  startup = { kind: 'personal', path: WORK, lineageId: 'L1' };
  events = [];
  user = 'user-a';
  lineage = 'L1';
});

describe('re-seal after a password change (spec 3.6)', () => {
  it('seals the new password under the current lineage and moves the startup lineage', async () => {
    store.entries.set('L1', { password: 'old', userId: 'user-a' });
    expect(savedUnlockAt(deps(), WORK)).toBe(true);
    lineage = 'L2';
    await resealAfterPasswordChange(deps(), OPEN_WORK, true, 'new');
    expect([...store.entries]).toEqual([['L2', { password: 'new', userId: 'user-a' }]]);
    expect(startup).toEqual({ kind: 'personal', path: WORK, lineageId: 'L2' });
    expect(events).toEqual([{ kind: 'resealed', name: 'Work' }]);
  });

  it('seals under the lineage the vault is open under when its file\'s lineage is unknown', async () => {
    store.entries.set('L1', { password: 'old', userId: 'user-a' });
    lineage = null;
    await resealAfterPasswordChange(deps(), OPEN_WORK, true, 'new');
    expect([...store.entries]).toEqual([['L-open', { password: 'new', userId: 'user-a' }]]);
    expect(startup).toEqual({ kind: 'personal', path: WORK, lineageId: 'L-open' });
  });

  it('does nothing when it was off before', async () => {
    await resealAfterPasswordChange(deps(), OPEN_WORK, false, 'new');
    expect(store.entries.size).toBe(0);
    expect(events).toEqual([]);
  });

  it('a refused seal forgets the old entry and says so', async () => {
    store.entries.set('L1', { password: 'old', userId: 'user-a' });
    store.sealResult = { ok: false, reason: 'weak' };
    await resealAfterPasswordChange(deps(), OPEN_WORK, true, 'new');
    expect(store.entries.size).toBe(0);
    expect(events).toEqual([{ kind: 'reseal-failed', name: 'Work' }]);
  });
});

describe('forget, release and own copy (spec 3.7)', () => {
  it('forgetAll reports only when something was forgotten', () => {
    expect(forgetAll(deps(), 'sign-out')).toBe(false);
    store.entries.set('L1', { password: 'p', userId: null });
    expect(forgetAll(deps(), 'sign-out')).toBe(true);
    expect(events).toEqual([{ kind: 'forgotten', reason: 'sign-out', name: null }]);
  });

  it('release of the startup vault resets it to the hub', () => {
    store.entries.set('L1', { password: 'p', userId: null });
    afterRelease(deps(), '/v/Other.conduit');
    expect(startup).toMatchObject({ kind: 'personal' });
    afterRelease(deps(), WORK);
    expect(startup).toEqual({ kind: 'hub' });
    expect(store.entries.size).toBe(0);
    expect(events).toEqual([{ kind: 'forgotten', reason: 'release', name: 'Work' }]);
  });

  it('own copy moves the startup vault to the copy and forgets the saved unlock', () => {
    store.entries.set('L1', { password: 'p', userId: null });
    afterOwnCopy(deps(), WORK, { path: '/v/Mine.conduit', lineageId: 'L9' });
    expect(startup).toEqual({ kind: 'personal', path: '/v/Mine.conduit', lineageId: 'L9' });
    expect(store.entries.size).toBe(0);
    expect(events).toEqual([{ kind: 'forgotten', reason: 'own-copy', name: 'Work' }]);
  });
});

describe('several vaults open at start: each keeps its own saved unlock', () => {
  const work = { kind: 'personal' as const, path: WORK, lineageId: 'L1' };
  const home = { kind: 'personal' as const, path: '/v/Home.conduit', lineageId: 'L2' };
  const team = { kind: 'team' as const, teamVaultId: 't1' };

  beforeEach(() => {
    startup = [work, team, home];
    store.entries.set('L1', { password: 'old', userId: 'user-a' });
    store.entries.set('L2', { password: 'home', userId: 'user-a' });
  });

  it('a password change re-seals that vault only and moves its lineage in place', async () => {
    expect(savedUnlockAt(deps(), WORK)).toBe(true);
    lineage = 'L5';
    await resealAfterPasswordChange(deps(), OPEN_WORK, true, 'new');
    expect(Object.fromEntries(store.entries)).toEqual({ L5: { password: 'new', userId: 'user-a' }, L2: { password: 'home', userId: 'user-a' } });
    expect(startup).toEqual([{ ...work, lineageId: 'L5' }, team, home]);
  });

  it('release drops that vault and its saved unlock; the others stay', () => {
    afterRelease(deps(), WORK);
    expect(startup).toEqual([team, home]);
    expect([...store.entries.keys()]).toEqual(['L2']);
    expect(events).toEqual([{ kind: 'forgotten', reason: 'release', name: 'Work' }]);
  });

  it('own copy takes the place of the original, and only the original\'s saved unlock goes', () => {
    afterOwnCopy(deps(), WORK, { path: '/v/Mine.conduit', lineageId: 'L9' });
    expect(startup).toEqual([{ kind: 'personal', path: '/v/Mine.conduit', lineageId: 'L9' }, team, home]);
    expect([...store.entries.keys()]).toEqual(['L2']);
  });
});

describe('watchAccountChange', () => {
  function fakeAuth() {
    const init: (() => void)[] = [];
    const change: (() => void)[] = [];
    const a = {
      initialized: false,
      onInitialized: (cb: () => void) => init.push(cb),
      onStateChange: (cb: () => void) => change.push(cb),
      hasInitialized: () => a.initialized,
      finishInit: () => {
        a.initialized = true;
        init.forEach((cb) => cb());
      },
      change: () => change.forEach((cb) => cb()),
    };
    return a;
  }

  it('ignores the session restore at startup', () => {
    const auth = fakeAuth();
    watchAccountChange(auth, deps());
    store.entries.set('L1', { password: 'p', userId: 'user-a' });
    user = null;
    auth.change();
    user = 'user-a';
    auth.change();
    auth.finishInit();
    auth.change();
    expect(store.entries.size).toBe(1);
  });

  for (const [from, to, reason] of [['user-a', null, 'sign-out'], ['user-a', 'user-b', 'account'], [null, 'user-a', 'account']] as const) {
    it(`${from} to ${to} forgets every entry and tells the renderer once`, () => {
      const auth = fakeAuth();
      user = from;
      watchAccountChange(auth, deps());
      auth.finishInit();
      store.entries.set('L1', { password: 'p', userId: from });
      user = to;
      auth.change();
      auth.change();
      expect(store.entries.size).toBe(0);
      expect(events).toEqual([{ kind: 'forgotten', reason, name: null }]);
    });
  }

  it('a failing store never throws into auth', () => {
    const auth = fakeAuth();
    watchAccountChange(auth, deps());
    auth.finishInit();
    store.removeAll = vi.fn(() => {
      throw new Error('fs');
    });
    user = 'user-b';
    expect(() => auth.change()).not.toThrow();
  });
});
