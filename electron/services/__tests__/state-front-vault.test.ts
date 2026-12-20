// @vitest-environment node
/**
 * How AppState closes sessions and which vault the window shows. The single-vault rule pinned
 * here before (one active vault: the team vault in front, else the selected personal vault) is
 * gone: every vault is named where it is used.
 */
import { describe, expect, it, vi } from 'vitest';
import type { AppState as AppStateType } from '../state.js';
import type { SessionOrigin } from '../session-record.js';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' }, BrowserWindow: class {} }));

const { AppState } = await import('../state.js');
const { SessionRegistry, MANUAL, externalAgent } = await import('../session-record.js');
const { OpenVaultRegistry } = await import('../open-vaults.js');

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

/** The AppState members closeAllSessions, selectVaultFile and selectOpenVault read. */
interface Held {
  readonly lineageId: string;
  readonly vault: Vault;
  readonly path: string;
}

function fakeState(opts: { held?: Held[] } = {}) {
  const calls: string[] = [];
  const held = opts.held ?? [];
  const state = {
    calls,
    openVaults: new OpenVaultRegistry<Vault>(),
    appSync: {
      heldVaults: () => held,
      heldForPath: (p: string) => held.find((h) => h.path === p) ?? null,
    },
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
    s.mcpConnections.register(record('ssh-1', { vault: { kind: 'personal', vaultId: 'lin-mine' }, entryId: 'e1', openedBy: MANUAL }));

    await AppState.prototype.closeAllSessions.call(as(s));

    expect(s.calls).toEqual(['terminals', 'rdp', 'vnc', 'web', 'commands']);
    expect(s.mcpConnections.size).toBe(0);
    expect(s.sessions.size).toBe(0);
  });
});

describe('closing every session', () => {
  it('drops sessions of every vault, and of no vault', async () => {
    const s = fakeState();
    s.mcpConnections.register(record('p', { vault: { kind: 'personal', vaultId: 'lin-mine' }, entryId: null, openedBy: MANUAL }));
    s.mcpConnections.register(record('t', { vault: { kind: 'team', vaultId: 'tv-1' }, entryId: null, openedBy: externalAgent(null) }));
    s.mcpConnections.register(record('n', { vault: null, entryId: null, openedBy: MANUAL }));

    await AppState.prototype.closeAllSessions.call(as(s));

    expect(s.mcpConnections.size).toBe(0);
  });
});

describe('several personal vaults open: the window shows one, every other stays open', () => {
  it('choosing a vault file that is not open shows its unlock screen: no vault in front, the open vault stays open', () => {
    const personal = vault('personal');
    const s = fakeState({ held: [{ lineageId: 'lineage-1', vault: personal, path: '/vaults/mine.conduit' }] });
    s.openVaults.open({ id: 'lineage-1', kind: 'personal', vault: personal });
    expect(AppState.prototype.selectVaultFile.call(as(s), '/vaults/other.conduit')).toEqual({ filePath: '/vaults/other.conduit', open: false });
    expect(personal.locked).toBe(false);
    expect(s.openVaults.activeId()).toBeNull();
  });

  it('choosing the file of an open vault brings that vault to front', () => {
    const a = vault('A');
    const s = fakeState({ held: [{ lineageId: 'lineage-a', vault: a, path: '/vaults/A.conduit' }] });
    s.openVaults.open({ id: 'lineage-a', kind: 'personal', vault: a });
    s.openVaults.activate(null);
    expect(AppState.prototype.selectVaultFile.call(as(s), '/vaults/A.conduit')).toEqual({ filePath: '/vaults/A.conduit', open: true });
    expect(s.openVaults.activeId()).toBe('lineage-a');
    expect(a.locked).toBe(false);
  });

  it('an open vault, personal or team, can be brought to front; one not open is refused', () => {
    const a = vault('A');
    const s = fakeState({ held: [{ lineageId: 'lineage-a', vault: a, path: '/vaults/A.conduit' }] });
    s.openVaults.open({ id: 'lineage-a', kind: 'personal', vault: a });
    s.openVaults.open({ id: 'tv-1', kind: 'team', vault: vault('team') });
    AppState.prototype.selectOpenVault.call(as(s), 'lineage-a');
    expect(s.openVaults.activeId()).toBe('lineage-a');
    AppState.prototype.selectOpenVault.call(as(s), 'tv-1');
    expect(s.openVaults.activeId()).toBe('tv-1');
    expect(() => AppState.prototype.selectOpenVault.call(as(s), 'nope')).toThrow('This vault is not open.');
  });
});
