// @vitest-environment node
/**
 * Which vaults the idle and screen-lock auto-lock acts on: every open vault that is not trusted.
 */
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const powerMonitor = Object.assign(new EventEmitter(), { idleSeconds: 0, getSystemIdleTime: () => powerMonitor.idleSeconds });
const locks: string[] = [];
const trusted: { vaultId: string; kind: 'personal' | 'team'; path: string | null; grantedAt: number }[] = [];
const state = {
  personalUnlocked: true,
  teamOpen: false,
  vault: { isUnlocked: () => state.personalUnlocked },
  appSync: {
    hasSession: () => state.personalUnlocked,
    isOpening: () => false,
    heldVaults: () => (state.personalUnlocked ? [{ lineageId: 'lineage-1', vault: {}, path: '/vaults/mine.conduit' }] : []),
  },
  teamVaultManager: {
    cancelOpening: () => undefined,
    getActiveVault: () => (state.teamOpen ? {} : null),
    getActiveVaultId: () => (state.teamOpen ? 'tv-1' : null),
    openVaultIds: () => (state.teamOpen ? ['tv-1'] : []),
  },
};

vi.mock('electron', () => ({ powerMonitor }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state } }));
vi.mock('../settings.js', () => ({ readSettings: () => ({ vault_idle_lock_minutes: 5 }) }));
vi.mock('../vault-trust.js', () => ({ trustPolicy: () => ({ records: trusted, teamTrustAllowed: () => true }) }));
vi.mock('../vault.js', () => ({
  // Stands in for lockWhenAway (tested in vault-locks.test.ts): the untrusted vaults lock, the trusted stay.
  lockWhenAwayFromMain: async (cause: string) => {
    const isTrusted = (id: string) => trusted.some((r) => r.vaultId === id);
    let locked = false;
    let keptOpen = 0;
    if (state.personalUnlocked && isTrusted('lineage-1')) keptOpen += 1;
    else if (state.personalUnlocked) {
      locks.push(`personal:${cause}`);
      state.personalUnlocked = false;
      locked = true;
    }
    if (state.teamOpen && isTrusted('tv-1')) keptOpen += 1;
    else if (state.teamOpen) {
      locks.push(`team:${cause}`);
      state.teamOpen = false;
      locked = true;
    }
    return { locked, keptOpen };
  },
}));

const { startVaultIdleLock } = await import('../vault-idle.js');
const { IDLE_CHECK_MS } = await import('../../services/vault/idle-lock.js');

function fakeWindow() {
  const sent: unknown[][] = [];
  return { sent, win: { isDestroyed: () => false, webContents: { send: (...args: unknown[]) => void sent.push(args) } } };
}

let stop: () => void = () => undefined;

beforeEach(() => {
  vi.useFakeTimers();
  locks.length = 0;
  trusted.length = 0;
  state.personalUnlocked = true;
  state.teamOpen = false;
  powerMonitor.idleSeconds = 0;
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe('idle and screen-lock auto-lock', () => {
  it('locks the personal vault after the idle time and tells the window why', async () => {
    const { sent, win } = fakeWindow();
    stop = startVaultIdleLock(() => win as never);
    powerMonitor.idleSeconds = 5 * 60;
    await vi.advanceTimersByTimeAsync(IDLE_CHECK_MS);
    expect(locks).toEqual(['personal:other']);
    expect(sent).toEqual([['vault-locked-by-system', { reason: 'idle' }]]);
  });

  it('locks on the OS screen lock', async () => {
    const { sent, win } = fakeWindow();
    stop = startVaultIdleLock(() => win as never);
    powerMonitor.emit('lock-screen');
    await vi.advanceTimersByTimeAsync(0);
    expect(locks).toEqual(['personal:other']);
    expect(sent).toEqual([['vault-locked-by-system', { reason: 'lock-screen' }]]);
  });
});

describe('the auto-lock locks every open vault', () => {
  it('locks an open team vault after the idle time', async () => {
    const { sent, win } = fakeWindow();
    state.personalUnlocked = false;
    state.teamOpen = true;
    stop = startVaultIdleLock(() => win as never);
    powerMonitor.idleSeconds = 5 * 60;
    await vi.advanceTimersByTimeAsync(IDLE_CHECK_MS);
    expect(locks).toEqual(['team:other']);
    expect(sent).toEqual([['vault-locked-by-system', { reason: 'idle' }]]);
  });

  it('locks an open team vault on the OS screen lock', async () => {
    const { sent, win } = fakeWindow();
    state.personalUnlocked = false;
    state.teamOpen = true;
    stop = startVaultIdleLock(() => win as never);
    powerMonitor.emit('lock-screen');
    await vi.advanceTimersByTimeAsync(0);
    expect(locks).toEqual(['team:other']);
    expect(sent).toEqual([['vault-locked-by-system', { reason: 'lock-screen' }]]);
  });

  it('with nothing open, nothing locks and the window is told nothing', async () => {
    const { sent, win } = fakeWindow();
    state.personalUnlocked = false;
    stop = startVaultIdleLock(() => win as never);
    powerMonitor.idleSeconds = 60 * 60;
    powerMonitor.emit('lock-screen');
    await vi.advanceTimersByTimeAsync(IDLE_CHECK_MS);
    expect(locks).toEqual([]);
    expect(sent).toEqual([]);
  });
});

describe('trusted vaults stay open on idle and screen lock', () => {
  it('with only a trusted vault open, neither the idle time nor the screen lock locks anything', async () => {
    const { sent, win } = fakeWindow();
    trusted.push({ vaultId: 'lineage-1', kind: 'personal', path: '/vaults/mine.conduit', grantedAt: 1 });
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    stop = startVaultIdleLock(() => win as never);
    powerMonitor.idleSeconds = 60 * 60;
    powerMonitor.emit('lock-screen');
    await vi.advanceTimersByTimeAsync(IDLE_CHECK_MS * 3);
    expect(locks).toEqual([]);
    expect(sent).toEqual([]);
    expect(state.personalUnlocked).toBe(true);
    expect(info).not.toHaveBeenCalled();
    info.mockRestore();
  });

  it('the screen lock locks the untrusted team vault, keeps the trusted personal vault, and tells the window both', async () => {
    const { sent, win } = fakeWindow();
    state.teamOpen = true;
    trusted.push({ vaultId: 'lineage-1', kind: 'personal', path: '/vaults/mine.conduit', grantedAt: 1 });
    stop = startVaultIdleLock(() => win as never);
    powerMonitor.emit('lock-screen');
    await vi.advanceTimersByTimeAsync(0);
    expect(locks).toEqual(['team:other']);
    expect(state.personalUnlocked).toBe(true);
    expect(sent).toEqual([['vault-locked-by-system', { reason: 'lock-screen', stillOpen: true }]]);
  });
});
