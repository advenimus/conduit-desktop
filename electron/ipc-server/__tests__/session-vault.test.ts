// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { chooseVaultOf, namesVault, sessionVaultField } from '../session-vault.js';
import { OpenVaultRegistry } from '../../services/open-vaults.js';
import { SessionRegistry, MANUAL, type SessionVault } from '../../services/session-record.js';
import type { RequestVaultState } from '../request-vault.js';

const REF = '{{cred:6f1c2f9e-3333-4c1a-8a1a-000000000001}}';
const WORK: SessionVault = { kind: 'personal', vaultId: 'lin-work' };

function fakeVault(file: string) {
  return { isUnlocked: () => true, getFilePath: () => file, getEntryMeta: () => ({}) };
}

function setup() {
  const work = fakeVault('/v/Work.conduit');
  const clinic = fakeVault('/v/clinic.conduit');
  const registry = new OpenVaultRegistry<ReturnType<typeof fakeVault>>();
  registry.open({ id: 'lin-work', kind: 'personal', vault: work });
  registry.open({ id: 'tv-clinic', kind: 'team', vault: clinic, name: 'Clinic', teamId: 't1' });
  const sessions = new SessionRegistry();
  const open = (id: string, vault: SessionVault | null) =>
    sessions.register({ session_id: id, name: id, connection_type: 'ssh', host: null, port: null, status: 'connected', created_at: 0, origin: { vault, entryId: null, openedBy: MANUAL } });
  const state = {
    openVaults: registry,
    mcpConnections: sessions,
    vault: work,
    currentVaultPath: '/v/Work.conduit',
    teamVaultManager: { getActiveVaultId: () => null, getActiveVaultName: () => null },
    getActiveVault: () => work,
  } as unknown as RequestVaultState;
  return { state, registry, open };
}

function reachedId(resolution: ReturnType<typeof chooseVaultOf>): string | null {
  if (resolution.kind === 'refused') return `refused ${(resolution.response.payload as { code: string }).code}`;
  return resolution.vault.reached()[0]?.label?.id ?? resolution.vault.kind;
}

const read = (payload: Record<string, unknown>) => ({ type: 'TerminalReadScreen', payload: { session_id: 's', ...payload } });
const typing = (payload: Record<string, unknown>) => ({ type: 'TerminalExecute', payload: { session_id: 's', command: `login ${REF}`, ...payload } });

describe('a session request reaches the vault the session was opened from', () => {
  it('treats a vault left empty, blank or null as not named', () => {
    const { state, open } = setup();
    open('s', WORK);
    for (const vault of [undefined, null, '', '   ']) expect([vault, reachedId(chooseVaultOf(read({ vault }), state))]).toEqual([vault, 'lin-work']);
  });

  it('refuses a vault that is not text, and a name no open vault has, before anything else', () => {
    const { state, open } = setup();
    open('s', WORK);
    expect(reachedId(chooseVaultOf(read({ vault: 42 }), state))).toBe('refused INVALID_ARGUMENT');
    expect(reachedId(chooseVaultOf(read({ vault: 'Home' }), state))).toBe('refused VAULT_NOT_OPEN');
  });

  it('refuses a session recorded against a vault of another kind under the same id', () => {
    const { state, open } = setup();
    open('s', { kind: 'team', vaultId: 'lin-work' });
    const refused = chooseVaultOf(read({}), state);
    expect(refused).toEqual({
      kind: 'refused',
      response: { type: 'Error', payload: { code: 'VAULT_NOT_OPEN', message: 'Session s was opened from a vault that is not open now. Ask the user to open that vault in Conduit.' } },
    });
  });

  it('refuses secrets of another vault typed into a session whose own vault is locked', () => {
    const { state, registry, open } = setup();
    open('s', WORK);
    registry.setLockReason('lin-work', 'open_elsewhere');
    expect(reachedId(chooseVaultOf(typing({ vault: 'Clinic' }), state))).toBe('refused VAULT_LOCKED');
  });

  it('lets a typing request name another vault for its refs, and refuses it on one with none', () => {
    const { state, open } = setup();
    open('s', WORK);
    expect(reachedId(chooseVaultOf(typing({ vault: 'Clinic' }), state))).toBe('tv-clinic');
    expect(reachedId(chooseVaultOf(typing({ vault: 'Clinic', command: 'uptime' }), state))).toBe('refused WRONG_VAULT');
  });

  it('leaves a request that names its vault for its entry to the vault it names, even with a session id in it', () => {
    const { state, open } = setup();
    open('s', WORK);
    const capture = { type: 'SecretCapture', payload: { connection_id: 's', owner_id: 'e1', label: 'Key', vault: 'Clinic' } };
    expect(reachedId(chooseVaultOf(capture, state))).toBe('tv-clinic');
  });
});

describe('namesVault and sessionVaultField', () => {
  it('a vault is named by any value but nothing, null or blank text', () => {
    expect([undefined, null, '', ' ', 'Work', 0].map(namesVault)).toEqual([false, false, false, false, true, true]);
  });

  it('labels a session of an open vault of the same kind, and nothing else', () => {
    const { state } = setup();
    expect(sessionVaultField(state as never, WORK)).toEqual({ vault: { id: 'lin-work', name: 'Work' } });
    expect(sessionVaultField(state as never, { kind: 'team', vaultId: 'lin-work' })).toEqual({});
    expect(sessionVaultField(state as never, null)).toEqual({});
  });
});
