// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MANUAL, SessionRegistry, commandSessionRecord, openVaultOf, webSessionRecord, type SessionRecord } from '../session-record.js';

describe('openVaultOf: the vault a new session is recorded against', () => {
  const a = { isUnlocked: () => true };
  const b = { isUnlocked: () => true };
  const state = (selected: { isUnlocked(): boolean }, team: string | null = null) => ({
    vault: selected,
    teamVaultManager: { getActiveVaultId: () => team },
    openVaults: { list: () => [{ id: 'lineage-a', vault: a }, { id: 'lineage-b', vault: b }] },
  });

  it('with several personal vaults open, the selected one, never simply the first', () => {
    expect(openVaultOf(state(b))).toEqual({ kind: 'personal', vaultId: 'lineage-b' });
    expect(openVaultOf(state(a))).toEqual({ kind: 'personal', vaultId: 'lineage-a' });
  });

  it('the team vault in front wins; a selected vault that is not open, or locked, gives none', () => {
    expect(openVaultOf(state(b, 'tv-1'))).toEqual({ kind: 'team', vaultId: 'tv-1' });
    expect(openVaultOf(state({ isUnlocked: () => true }))).toBeNull();
    expect(openVaultOf(state({ isUnlocked: () => false }))).toBeNull();
  });
});

const origin = { vault: null, entryId: null, openedBy: MANUAL };
const shell: SessionRecord = {
  session_id: 'shell-1', name: 'Local Shell', connection_type: 'local_shell', host: null, port: null,
  status: 'connected', created_at: 1, origin,
};

describe('SessionRegistry change listeners', () => {
  it('hears every session that opens or closes, and nothing when nothing changed', () => {
    const registry = new SessionRegistry();
    let heard = 0;
    registry.onChange(() => { heard += 1; });

    registry.register(shell);
    expect(heard).toBe(1);
    registry.delete('shell-1');
    expect(heard).toBe(2);
    registry.delete('shell-1');
    expect(heard).toBe(2);
    registry.register(shell);
    registry.clear();
    expect(heard).toBe(4);
    registry.clear();
    expect(heard).toBe(4);
  });
});

describe('SessionRegistry job count', () => {
  it('counts terminal, RDP and VNC sessions as jobs but not web pages or command runs, which are counted as sessions elsewhere', () => {
    const registry = new SessionRegistry();
    registry.register(shell);
    registry.register(webSessionRecord('web-1', 'https://example.com', origin));
    registry.register(commandSessionRecord('cmd-1', 'Restart', origin));

    expect(registry.size).toBe(3);
    expect(registry.jobCount()).toBe(1);
  });
});
