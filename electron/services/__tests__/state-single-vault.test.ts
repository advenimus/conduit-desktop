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

/** The AppState members closeAllSessions, getActiveVault and switchVault read. */
interface Held {
  readonly lineageId: string;
  readonly vault: Vault;
  readonly path: string;
}

function fakeState(opts: { team?: Vault | null; personal?: Vault; syncOpening?: boolean; held?: Held[] } = {}) {
  const calls: string[] = [];
  const held = opts.held ?? [];
  const state = {
    calls,
    vault: opts.personal ?? vault('personal'),
    currentVaultPath: '/vaults/mine.conduit',
    openVaults: new OpenVaultRegistry<Vault>(),
    teamVaultManager: { getActiveVault: () => opts.team ?? null },
    appSync: {
      isOpening: () => opts.syncOpening ?? false,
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
    s.mcpConnections.register(record('p', { vault: { kind: 'personal', vaultId: 'lin-mine' }, entryId: null, openedBy: MANUAL }));
    s.mcpConnections.register(record('t', { vault: { kind: 'team', vaultId: 'tv-1' }, entryId: null, openedBy: externalAgent(null) }));
    s.mcpConnections.register(record('n', { vault: null, entryId: null, openedBy: MANUAL }));

    await AppState.prototype.closeAllSessions.call(as(s));

    expect(s.mcpConnections.size).toBe(0);
  });

});

describe('several personal vaults open (replaces: switching is refused while a vault is open, and locks the old one)', () => {
  it('switching to another vault file while one is open keeps it open; the other file is selected with no vault in front', () => {
    const personal = vault('personal');
    const s = fakeState({ personal, held: [{ lineageId: 'lineage-1', vault: personal, path: '/vaults/mine.conduit' }] });
    s.openVaults.open({ id: 'lineage-1', kind: 'personal', vault: personal });
    AppState.prototype.switchVault.call(as(s), '/vaults/other.conduit');
    expect(personal.locked).toBe(false);
    expect(s.vault).not.toBe(personal);
    expect(s.currentVaultPath).toBe('/vaults/other.conduit');
    expect(s.openVaults.activeId()).toBeNull();
  });

  it('switching to the file of an open vault selects that vault and brings it to front', () => {
    const a = vault('A');
    const b = vault('B', false);
    const s = fakeState({ personal: b, held: [{ lineageId: 'lineage-a', vault: a, path: '/vaults/A.conduit' }] });
    s.openVaults.open({ id: 'lineage-a', kind: 'personal', vault: a });
    s.openVaults.activate(null);
    AppState.prototype.switchVault.call(as(s), '/vaults/A.conduit');
    expect(s.vault).toBe(a);
    expect(s.currentVaultPath).toBe('/vaults/A.conduit');
    expect(s.openVaults.activeId()).toBe('lineage-a');
    expect(a.locked).toBe(false);
  });

  it('switching is refused while an unlock runs (it opens into the selected vault)', () => {
    const personal = vault('personal');
    const s = fakeState({ personal, syncOpening: true });
    expect(() => AppState.prototype.switchVault.call(as(s), '/vaults/other.conduit')).toThrow('The vault is still opening. Wait for it to finish.');
    expect(s.vault).toBe(personal);
  });

  it('switching away from a vault that is not open locks it, as before', () => {
    const personal = vault('personal');
    const s = fakeState({ personal });
    AppState.prototype.switchVault.call(as(s), '/vaults/other.conduit');
    expect(personal.locked).toBe(true);
    expect(s.currentVaultPath).toBe('/vaults/other.conduit');
  });

  it('an open vault, personal or team, can be brought to front; a personal one becomes the selected vault', () => {
    const a = vault('A');
    const s = fakeState({ personal: vault('B'), held: [{ lineageId: 'lineage-a', vault: a, path: '/vaults/A.conduit' }] });
    s.openVaults.open({ id: 'lineage-a', kind: 'personal', vault: a });
    s.openVaults.open({ id: 'tv-1', kind: 'team', vault: vault('team') });
    AppState.prototype.selectOpenVault.call(as(s), 'lineage-a');
    expect(s.vault).toBe(a);
    expect(s.currentVaultPath).toBe('/vaults/A.conduit');
    expect(s.openVaults.activeId()).toBe('lineage-a');
    AppState.prototype.selectOpenVault.call(as(s), 'tv-1');
    expect(s.openVaults.activeId()).toBe('tv-1');
    expect(s.vault).toBe(a);
    expect(() => AppState.prototype.selectOpenVault.call(as(s), 'nope')).toThrow('This vault is not open.');
  });
});
