// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { chooseVaultInReach, OUT_OF_REACH_CODE } from '../chat-vault-reach.js';
import { OpenVaultRegistry } from '../../services/open-vaults.js';
import { SessionRegistry, MANUAL, type SessionVault } from '../../services/session-record.js';
import { ALL_OPEN_VAULTS, type VaultReach } from '../../services/chats/vault-reach.js';
import type { RequestVaultState, VaultResolution } from '../request-vault.js';

const REF = '{{cred:6f1c2f9e-3333-4c1a-8a1a-000000000001}}';
const WORK: SessionVault = { kind: 'personal', vaultId: 'lin-work' };
const CLINIC: SessionVault = { kind: 'team', vaultId: 'tv-clinic' };
const ONLY_WORK: VaultReach = { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] };
const ONLY_CLINIC: VaultReach = { kind: 'chosen', vaults: [{ id: 'tv-clinic', name: 'Clinic' }] };
const OUT_OF_REACH_HINT = 'Ask the user to add the vault to this chat in Conduit, from the Can reach chips in the chat header.';

function fakeVault(file: string) {
  return { isUnlocked: () => true, getFilePath: () => file, getEntryMeta: () => ({}) };
}

function setup() {
  const registry = new OpenVaultRegistry<ReturnType<typeof fakeVault>>();
  registry.open({ id: 'lin-work', kind: 'personal', vault: fakeVault('/v/Work.conduit') });
  registry.open({ id: 'tv-clinic', kind: 'team', vault: fakeVault('/v/clinic.conduit'), name: 'Clinic', teamId: 't1' });
  const sessions = new SessionRegistry();
  const open = (id: string, vault: SessionVault | null) =>
    sessions.register({ session_id: id, name: id, connection_type: 'ssh', host: null, port: null, status: 'connected', created_at: 0, origin: { vault, entryId: null, openedBy: MANUAL } });
  const state = { openVaults: registry, mcpConnections: sessions } as unknown as RequestVaultState;
  return { state, registry, open };
}

type Resolution = VaultResolution<unknown>;

function reachedIds(resolution: Resolution): string[] | string {
  if (resolution.kind === 'refused') return `refused ${(resolution.response.payload as { code: string }).code}`;
  return resolution.vault.reached().map((r) => r.label.id);
}

function refusal(resolution: Resolution): { code: string; message: string } {
  if (resolution.kind !== 'refused') throw new Error(`reached ${reachedIds(resolution)}`);
  return resolution.response.payload as { code: string; message: string };
}

function reached(resolution: Resolution) {
  if (resolution.kind === 'refused') throw new Error(`refused ${refusal(resolution).code}`);
  return resolution.vault;
}

const info = (vault?: unknown) => ({ type: 'EntryGetInfo', payload: { id: 'e-1', ...(vault === undefined ? {} : { vault }) } });
const list = (vault?: unknown) => ({ type: 'EntryList', payload: vault === undefined ? {} : { vault } });
const read = (session: string) => ({ type: 'TerminalReadScreen', payload: { session_id: session } });

describe('a chat reaches only the vaults in its reach', () => {
  it('reaches every open vault when its reach is all open vaults, or when the request is not from a chat', () => {
    const { state } = setup();
    for (const reach of [null, ALL_OPEN_VAULTS]) {
      expect(reachedIds(chooseVaultInReach(info('Clinic'), state, reach))).toEqual(['tv-clinic']);
      expect(reachedIds(chooseVaultInReach(list(), state, reach))).toEqual(['lin-work', 'tv-clinic']);
    }
  });

  it('refuses a vault outside its reach, named by its name or its id, and says which vaults it can reach', () => {
    const { state } = setup();
    for (const named of ['Clinic', 'tv-clinic', ' Clinic ']) {
      expect(refusal(chooseVaultInReach(info(named), state, ONLY_WORK))).toEqual({
        code: OUT_OF_REACH_CODE,
        message: `This chat cannot reach the vault "Clinic". Vaults it can reach: "Work" (id lin-work). ${OUT_OF_REACH_HINT}`,
      });
    }
    expect(refusal(chooseVaultInReach(list('Clinic'), state, ONLY_WORK)).code).toBe(OUT_OF_REACH_CODE);
  });

  it('acts in the one vault in its reach when the request names none, though another vault is open', () => {
    const { state } = setup();
    expect(reachedIds(chooseVaultInReach(info(), state, ONLY_WORK))).toEqual(['lin-work']);
    expect(reachedIds(chooseVaultInReach(info(), state, ONLY_CLINIC))).toEqual(['tv-clinic']);
    expect(reachedIds(chooseVaultInReach(info('Work'), state, ONLY_WORK))).toEqual(['lin-work']);
  });

  it('lists and searches only the vaults in its reach, and names the open vaults it left out', () => {
    const { state, registry } = setup();
    registry.open({ id: 'tv-later', kind: 'team', vault: fakeVault('/v/later.conduit'), name: 'Later', teamId: 't1' });
    const vault = reached(chooseVaultInReach(list(), state, ONLY_WORK));
    expect(vault.reached().map((r) => r.label.id)).toEqual(['lin-work']);
    expect(vault.skipped()).toEqual([
      { id: 'tv-clinic', name: 'Clinic', reason: 'outside_chat_reach' },
      { id: 'tv-later', name: 'Later', reason: 'outside_chat_reach' },
    ]);
    const all = reached(chooseVaultInReach(list(), state, ALL_OPEN_VAULTS));
    expect(all.reached().map((r) => r.label.id)).toEqual(['lin-work', 'tv-clinic', 'tv-later']);
    expect(all.skipped()).toEqual([]);
  });

  it('names a locked vault in its reach as locked, and one outside it as outside its reach', () => {
    const { state, registry } = setup();
    registry.open({ id: 'tv-third', kind: 'team', vault: fakeVault('/v/third.conduit'), name: 'Third', teamId: 't1' });
    registry.setLockReason('tv-third', 'open_elsewhere');
    const reach: VaultReach = { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }, { id: 'tv-third', name: 'Third' }] };
    expect(reached(chooseVaultInReach(list(), state, reach)).skipped()).toEqual([
      { id: 'tv-third', name: 'Third', reason: 'open_elsewhere' },
      { id: 'tv-clinic', name: 'Clinic', reason: 'outside_chat_reach' },
    ]);
  });

  it('asks about only the vaults in its reach', () => {
    const { state } = setup();
    expect(reached(chooseVaultInReach(info(), state, ONLY_WORK)).question()).toEqual({ id: '/v/Work.conduit', name: 'Work' });
    const both: VaultReach = { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }, { id: 'tv-clinic', name: 'Clinic' }] };
    expect(reached(chooseVaultInReach(list(), state, both)).question()).toEqual({ id: '/v/Work.conduit\ntv-clinic', name: 'Work and Clinic' });
  });

  it('refuses a session opened from a vault outside its reach, and acts in one of its own vault or of none', () => {
    const { state, open } = setup();
    open('s-clinic', CLINIC);
    open('s-work', WORK);
    open('s-shell', null);
    expect(refusal(chooseVaultInReach(read('s-clinic'), state, ONLY_WORK))).toEqual({
      code: OUT_OF_REACH_CODE,
      message: `Session s-clinic was opened from the vault "Clinic", which this chat cannot reach. ${OUT_OF_REACH_HINT}`,
    });
    expect(refusal(chooseVaultInReach({ type: 'ConnectionClose', payload: { id: 's-clinic' } }, state, ONLY_WORK)).code).toBe(OUT_OF_REACH_CODE);
    expect(reachedIds(chooseVaultInReach(read('s-work'), state, ONLY_WORK))).toEqual(['lin-work']);
    expect(reached(chooseVaultInReach(read('s-shell'), state, ONLY_WORK)).kind).toBe('none');
  });

  it('refuses secrets of a vault outside its reach typed into a session of none', () => {
    const { state, open } = setup();
    open('s-shell', null);
    const typing = { type: 'TerminalExecute', payload: { session_id: 's-shell', command: `login ${REF}`, vault: 'Clinic' } };
    expect(refusal(chooseVaultInReach(typing, state, ONLY_WORK)).code).toBe(OUT_OF_REACH_CODE);
    const unnamed = { type: 'TerminalExecute', payload: { session_id: 's-shell', command: `login ${REF}` } };
    expect(reachedIds(chooseVaultInReach(unnamed, state, ONLY_WORK))).toEqual(['lin-work']);
  });

  it('reaches its own vault when a vault outside its reach has the same name', () => {
    const { state, registry } = setup();
    registry.open({ id: 'tv-work', kind: 'team', vault: fakeVault('/v/team-work.conduit'), name: 'Work', teamId: 't1' });
    expect(reachedIds(chooseVaultInReach(info('Work'), state, ONLY_WORK))).toEqual(['lin-work']);
    const teamWork: VaultReach = { kind: 'chosen', vaults: [{ id: 'tv-work', name: 'Work' }] };
    expect(reachedIds(chooseVaultInReach(info('Work'), state, teamWork))).toEqual(['tv-work']);
  });

  it('says none of its vaults is open, rather than that no vault is, when only vaults outside its reach are', () => {
    const { state, registry } = setup();
    registry.close('lin-work');
    const message = 'None of the vaults this chat can reach is open: "Work". Ask the user to open one, or to add an open vault to this chat from the Can reach chips in the chat header.';
    expect(reached(chooseVaultInReach(info(), state, ONLY_WORK)).locked('Vault is locked').payload).toEqual({ code: OUT_OF_REACH_CODE, message });
    expect(reached(chooseVaultInReach(list(), state, ONLY_WORK)).locked('Vault is locked').payload).toEqual({ code: OUT_OF_REACH_CODE, message });
    expect(reached(chooseVaultInReach({ type: 'LocalShellCreate', payload: {} }, state, ONLY_WORK)).question()).toBeNull();
    expect(refusal(chooseVaultInReach(info('Clinic'), state, ONLY_WORK)).message).toBe(
      `This chat cannot reach the vault "Clinic". Vaults it can reach: none is open. ${OUT_OF_REACH_HINT}`,
    );
  });

  it('keeps the locked answer of a vault in its reach that is locked', () => {
    const { state, registry } = setup();
    registry.setLockReason('lin-work', 'open_elsewhere');
    expect(refusal(chooseVaultInReach(info(), state, ONLY_WORK)).code).toBe('VAULT_LOCKED');
    expect(refusal(chooseVaultInReach(list(), state, ONLY_WORK)).code).toBe('VAULT_LOCKED');
  });

  it('tells which sessions are in its reach: those of its vaults and those of no vault', () => {
    const { state } = setup();
    const vault = reached(chooseVaultInReach(list(), state, ONLY_WORK));
    expect([WORK, CLINIC, null].map((ref) => vault.sessionInReach?.(ref))).toEqual([true, false, true]);
    const all = reached(chooseVaultInReach(list(), state, null));
    expect([WORK, CLINIC, null].map((ref) => all.sessionInReach?.(ref) ?? true)).toEqual([true, true, true]);
  });

  it('leaves a session of an unknown id, or of a vault not open now, to the usual choice', () => {
    const { state, open } = setup();
    open('s-gone', { kind: 'team', vaultId: 'tv-gone' });
    expect(refusal(chooseVaultInReach(read('s-gone'), state, ONLY_WORK)).code).toBe('VAULT_NOT_OPEN');
    expect(chooseVaultInReach(read('s-unknown'), state, ONLY_WORK).kind).toBe('reached');
  });

  it('reads a request with no payload, and refuses a vault named by something other than text', () => {
    const { state } = setup();
    expect(reachedIds(chooseVaultInReach({ type: 'EntryList' }, state, ONLY_WORK))).toEqual(['lin-work']);
    expect(refusal(chooseVaultInReach(info(42), state, ONLY_WORK)).code).toBe('INVALID_ARGUMENT');
  });

  it('names every vault of its reach when none is open', () => {
    const { state, registry } = setup();
    registry.close('lin-work');
    registry.close('tv-clinic');
    registry.open({ id: 'tv-other', kind: 'team', vault: fakeVault('/v/other.conduit'), name: 'Other', teamId: 't1' });
    const both: VaultReach = { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }, { id: 'tv-clinic', name: 'Clinic' }] };
    expect((reached(chooseVaultInReach(list(), state, both)).locked('Vault is locked').payload as { message: string }).message).toContain(
      'None of the vaults this chat can reach is open: "Work", "Clinic".',
    );
  });

  it('names the vaults left out only for lists, and keeps the usual locked answer while a vault in reach is open', () => {
    const { state } = setup();
    const one = reached(chooseVaultInReach(info(), state, ONLY_WORK));
    expect(one.skipped()).toEqual([]);
    expect(one.locked('Vault is locked').payload).toMatchObject({ code: 'VAULT_LOCKED' });
  });

  it('answers as without a reach when the chat reaches all open vaults and none is open', () => {
    const { state, registry } = setup();
    registry.close('lin-work');
    registry.close('tv-clinic');
    expect(reached(chooseVaultInReach(info(), state, ALL_OPEN_VAULTS)).locked('Vault is locked').payload).toMatchObject({ code: 'VAULT_LOCKED' });
  });

  it('reaches a vault as a reached resolution', () => {
    const { state } = setup();
    expect(chooseVaultInReach(info(), state, ONLY_WORK).kind).toBe('reached');
  });
});
