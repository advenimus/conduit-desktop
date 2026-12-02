// @vitest-environment node
/**
 * Characterisation: how AppState picks the one vault everything acts on, and how it closes
 * sessions. Tests under "single-vault rule" describe behaviour the multi-vault work changes on
 * purpose; the rest must keep passing for the one-vault case.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AppState as AppStateType } from '../state.js';
import type { SessionOrigin } from '../session-record.js';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' }, BrowserWindow: class {} }));

const { AppState } = await import('../state.js');
const { SessionRegistry, MANUAL, externalAgent } = await import('../session-record.js');

type Vault = { name: string; lock: () => void; isUnlocked: () => boolean };

function vault(name: string, unlocked = true): Vault & { locked: boolean } {
  const v = {
    name,
    locked: !unlocked,
    lock: () => {
      v.locked = true;
    },
    isUnlocked: () => !v.locked,
  };
  return v;
}

function record(id: string, origin: SessionOrigin) {
  return { session_id: id, name: id, connection_type: 'ssh', host: 'h', port: 22, status: 'connected' as const, created_at: 0, origin };
}

/** The AppState members closeAllSessions, getActiveVault and switchVault read. */
function fakeState(opts: { team?: Vault | null; personal?: Vault; syncOpen?: boolean; syncOpening?: boolean } = {}) {
  const calls: string[] = [];
  const state = {
    calls,
    vault: opts.personal ?? vault('personal'),
    currentVaultPath: '/vaults/mine.conduit',
    teamVaultManager: { getActiveVault: () => opts.team ?? null },
    appSync: { isOpen: () => opts.syncOpen ?? false, isOpening: () => opts.syncOpening ?? false },
    mcpConnections: new SessionRegistry(),
    sessions: new Map([['s1', { id: 's1' }]]),
    terminalManager: { dispose: () => calls.push('terminals') },
    rdpManager: { closeAll: async () => void calls.push('rdp') },
    vncManager: { disconnectAll: () => calls.push('vnc') },
    webManager: { destroyAll: () => calls.push('web') },
    commandExecutor: { closeAll: () => calls.push('commands') },
  };
  return state;
}

const as = (s: ReturnType<typeof fakeState>) => s as unknown as AppStateType;

describe('closing sessions', () => {
  it('closes every kind of session and forgets every session record', async () => {
    const s = fakeState();
    s.mcpConnections.register(record('ssh-1', { vault: { kind: 'personal', path: '/vaults/mine.conduit' }, entryId: 'e1', openedBy: MANUAL }));

    await AppState.prototype.closeAllSessions.call(as(s));

    expect(s.calls).toEqual(['terminals', 'rdp', 'vnc', 'web', 'commands']);
    expect(s.mcpConnections.size).toBe(0);
    expect(s.sessions.size).toBe(0);
  });
});

describe('single-vault rule: one active vault (changes when several vaults can be open)', () => {
  it('the open team vault is the active vault, even while a personal vault is unlocked', () => {
    const team = vault('team');
    const s = fakeState({ team });
    expect(AppState.prototype.getActiveVault.call(as(s))).toBe(team);
  });

  it('with no team vault open the personal vault is the active vault, locked or not', () => {
    const personal = vault('personal', false);
    const s = fakeState({ personal });
    expect(AppState.prototype.getActiveVault.call(as(s))).toBe(personal);
  });

  it('closing sessions is global: it drops sessions of every vault, and of no vault', async () => {
    const s = fakeState();
    s.mcpConnections.register(record('p', { vault: { kind: 'personal', path: '/vaults/mine.conduit' }, entryId: null, openedBy: MANUAL }));
    s.mcpConnections.register(record('t', { vault: { kind: 'team', vaultId: 'tv-1' }, entryId: null, openedBy: externalAgent(null) }));
    s.mcpConnections.register(record('n', { vault: null, entryId: null, openedBy: MANUAL }));

    await AppState.prototype.closeAllSessions.call(as(s));

    expect(s.mcpConnections.size).toBe(0);
  });

  it('switching to another personal vault file is refused while the sync slot holds a vault', () => {
    for (const busy of [{ syncOpen: true }, { syncOpening: true }]) {
      const personal = vault('personal');
      const s = fakeState({ personal, ...busy });
      expect(() => AppState.prototype.switchVault.call(as(s), '/vaults/other.conduit')).toThrow('Lock the open vault before switching');
      expect(s.vault).toBe(personal);
      expect(personal.locked).toBe(false);
    }
  });

  it('switching replaces the one personal vault: the old one is locked and the path follows', () => {
    const personal = vault('personal');
    const s = fakeState({ personal });
    AppState.prototype.switchVault.call(as(s), '/vaults/other.conduit');
    expect(personal.locked).toBe(true);
    expect(s.vault).not.toBe(personal);
    expect(s.currentVaultPath).toBe('/vaults/other.conduit');
  });
});
