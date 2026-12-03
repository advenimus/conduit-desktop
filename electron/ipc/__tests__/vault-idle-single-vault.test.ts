// @vitest-environment node
/**
 * Characterisation: which vault the idle and screen-lock auto-lock acts on today. Tests under
 * "single-vault rule" describe behaviour the multi-vault work changes on purpose.
 */
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const powerMonitor = Object.assign(new EventEmitter(), { idleSeconds: 0, getSystemIdleTime: () => powerMonitor.idleSeconds });
const locks: string[] = [];
const state = {
  personalUnlocked: true,
  teamOpen: false,
  vault: { isUnlocked: () => state.personalUnlocked },
  appSync: { hasSession: () => state.personalUnlocked },
  teamVaultManager: {
    getActiveVault: () => (state.teamOpen ? {} : null),
    getActiveVaultId: () => (state.teamOpen ? 'tv-1' : null),
    openVaultIds: () => (state.teamOpen ? ['tv-1'] : []),
  },
};

vi.mock('electron', () => ({ powerMonitor }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state } }));
vi.mock('../settings.js', () => ({ readSettings: () => ({ vault_idle_lock_minutes: 5 }) }));
vi.mock('../vault.js', () => ({
  lockVaultFromMain: async () => {
    if (state.personalUnlocked) locks.push('personal');
    if (state.teamOpen) locks.push('team');
    state.personalUnlocked = false;
    state.teamOpen = false;
    return true;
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
    expect(locks).toEqual(['personal']);
    expect(sent).toEqual([['vault-locked-by-system', { reason: 'idle' }]]);
  });

  it('locks on the OS screen lock', async () => {
    const { sent, win } = fakeWindow();
    stop = startVaultIdleLock(() => win as never);
    powerMonitor.emit('lock-screen');
    await vi.advanceTimersByTimeAsync(0);
    expect(locks).toEqual(['personal']);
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
    expect(locks).toEqual(['team']);
    expect(sent).toEqual([['vault-locked-by-system', { reason: 'idle' }]]);
  });

  it('locks an open team vault on the OS screen lock', async () => {
    const { sent, win } = fakeWindow();
    state.personalUnlocked = false;
    state.teamOpen = true;
    stop = startVaultIdleLock(() => win as never);
    powerMonitor.emit('lock-screen');
    await vi.advanceTimersByTimeAsync(0);
    expect(locks).toEqual(['team']);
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
