// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenVaultRegistry } from '../../services/open-vaults.js';
import { SessionRegistry, MANUAL } from '../../services/session-record.js';
import { chooseRequestVault, everyVault, namedVault, noVault, pairingRefusal, vaultNameOf, type ReachedVault, type RequestVaultState } from '../request-vault.js';
import { OPEN_ELSEWHERE_MESSAGE } from '../vault-guard.js';

function fakeVault(file: string, entries: string[] = []) {
  const v = {
    unlocked: true,
    blocked: false,
    isUnlocked: () => v.unlocked,
    getFilePath: () => file,
    getEntryMeta: (id: string) => {
      if (v.blocked) throw Object.assign(new Error('Vault is locked'), { name: 'VaultLockedError', reason: 'open_elsewhere' });
      if (id === 'memory-1') return { id, entry_type: 'document', config: { memory: { v: 1, about: 'you' }, embedded: {} } };
      if (!entries.includes(id)) throw new Error(`Entry not found: ${id}`);
      return { id };
    },
  };
  return v;
}

function twoVaults() {
  const work = fakeVault('/v/Work.conduit', ['w1', 'shared']);
  const clinic = fakeVault('/v/clinic.conduit', ['c1', 'shared']);
  const registry = new OpenVaultRegistry<ReturnType<typeof fakeVault>>();
  registry.open({ id: 'lin-work', kind: 'personal', vault: work });
  registry.open({ id: 'tv-clinic', kind: 'team', vault: clinic, name: 'Clinic' });
  const appSync = { hasConflictForEntry: vi.fn((id: string, lineage?: string) => id === 'w1' && lineage === 'lin-work') };
  const state = {
    openVaults: registry,
    mcpConnections: new SessionRegistry(),
    appSync,
  } as unknown as RequestVaultState;
  return { work, clinic, registry, appSync, state, named: (id: string) => namedVault<ReachedVault>(state, registry.get(id)!) };
}

describe('the names agents see', () => {
  it('a team vault by its name, a personal vault by its file name', () => {
    const vault = fakeVault('/v/a.conduitx.conduit');
    expect(vaultNameOf({ kind: 'team', name: 'Clinic', vault })).toBe('Clinic');
    expect(vaultNameOf({ kind: 'team', name: null, vault })).toBe('Team vault');
    expect(vaultNameOf({ kind: 'personal', name: null, vault })).toBe('a.conduitx');
    expect(vaultNameOf({ kind: 'personal', name: null, vault: fakeVault('C:\\v\\Home.conduit') })).toBe('Home');
    expect(vaultNameOf({ kind: 'personal', name: null, vault: fakeVault('/v/.conduit') })).toBe('Vault');
  });
});

describe('a named vault', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reaches that vault only, labels it, and names it in questions and records', () => {
    const { work, clinic, named } = twoVaults();
    const team = named('tv-clinic');
    expect(team.kind).toBe('named');
    expect(team.unlocked()).toBe(clinic);
    expect(team.reached()).toEqual([{ vault: clinic, label: { id: 'tv-clinic', name: 'Clinic' } }]);
    expect(team.skipped()).toEqual([]);
    expect(team.question()).toEqual({ id: 'tv-clinic', name: 'Clinic' });
    expect(team.record()).toEqual({ id: 'tv-clinic', name: 'Clinic', kind: 'team' });
    expect(team.ref()).toEqual({ kind: 'team', vaultId: 'tv-clinic' });
    const personal = named('lin-work');
    expect(personal.unlocked()).toBe(work);
    expect(personal.question()).toEqual({ id: '/v/Work.conduit', name: 'Work' });
    expect(personal.record()).toEqual({ id: '/v/Work.conduit', name: 'Work', kind: 'personal' });
  });

  it('reaches nothing once it locks, closes, soft-locks or is replaced by another vault under the same id', () => {
    const { work, registry, named } = twoVaults();
    const gone = (reach: ReturnType<typeof named>) => [reach.unlocked(), reach.reached(), reach.question(), reach.record()];
    let reach = named('lin-work');
    work.unlocked = false;
    expect(gone(reach)).toEqual([null, [], null, null]);
    work.unlocked = true;
    registry.setLockReason('lin-work', 'open_elsewhere');
    expect(gone(reach)).toEqual([null, [], null, null]);
    registry.setLockReason('lin-work', null);
    expect(reach.unlocked()).toBe(work);
    registry.close('lin-work');
    expect(gone(reach)).toEqual([null, [], null, null]);
    registry.open({ id: 'lin-work', kind: 'personal', vault: fakeVault('/v/Work.conduit') });
    expect(gone(reach)).toEqual([null, [], null, null]);
    reach = named('lin-work');
    expect(reach.unlocked()).not.toBeNull();
  });

  it('says why it is locked, or the message given', () => {
    const { registry, named } = twoVaults();
    const reach = named('lin-work');
    expect(reach.locked('Vault is locked')).toEqual({ type: 'Error', payload: { code: 'VAULT_LOCKED', message: 'Vault is locked' } });
    registry.setLockReason('lin-work', 'open_elsewhere');
    expect(reach.locked('Vault is locked')).toEqual({ type: 'Error', payload: { code: 'VAULT_LOCKED', message: OPEN_ELSEWHERE_MESSAGE, reason: 'open_elsewhere' } });
  });

  it('asks the sync engine of that personal vault about conflicts, never for a team vault, and is false when the lookup fails', () => {
    const { appSync, named, work, state } = twoVaults();
    expect(named('lin-work').hasConflict('w1')).toBe(true);
    expect(appSync.hasConflictForEntry).toHaveBeenCalledWith('w1', 'lin-work');
    expect(named('tv-clinic').hasConflict('w1')).toBe(false);
    expect(appSync.hasConflictForEntry).toHaveBeenCalledTimes(1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    appSync.hasConflictForEntry.mockImplementation(() => { throw new TypeError('boom'); });
    expect(named('lin-work').hasConflict('w1')).toBe(false);
    expect(warn).toHaveBeenCalledWith('[sync] has_conflict lookup failed:', 'TypeError');
    work.unlocked = false;
    expect(named('lin-work').hasConflict('w1')).toBe(false);
    expect(namedVault({ ...state, appSync: undefined } as RequestVaultState, twoVaults().registry.get('lin-work')!).hasConflict('w1')).toBe(false);
  });
});

describe('every open vault', () => {
  it('reaches each open vault with its label, skips locked ones with their reason, and names them all in a question', () => {
    const { work, clinic, registry, state } = twoVaults();
    registry.open({ id: 'lin-home', kind: 'personal', vault: fakeVault('/v/Home.conduit') });
    const every = everyVault(state);
    expect([every.kind, every.unlocked(), every.record(), every.ref(), every.hasConflict('w1')]).toEqual(['every', null, null, null, false]);
    expect(every.reached().map((r) => r.label)).toEqual([{ id: 'lin-work', name: 'Work' }, { id: 'tv-clinic', name: 'Clinic' }, { id: 'lin-home', name: 'Home' }]);
    expect(every.question()).toEqual({ id: '/v/Work.conduit\ntv-clinic\n/v/Home.conduit', name: 'Work, Clinic and Home' });
    registry.setLockReason('lin-home', 'not_owner');
    clinic.unlocked = false;
    expect(every.reached()).toEqual([{ vault: work, label: { id: 'lin-work', name: 'Work' } }]);
    expect(every.skipped()).toEqual([{ id: 'tv-clinic', name: 'Clinic', reason: 'locked' }, { id: 'lin-home', name: 'Home', reason: 'not_owner' }]);
    expect(every.question()).toEqual({ id: '/v/Work.conduit', name: 'Work' });
  });

  it('is locked with the message given while nothing is locked, and names the locked vaults otherwise', () => {
    const { work, clinic, state } = twoVaults();
    expect(everyVault(state).locked('No vault is open.')).toEqual({ type: 'Error', payload: { code: 'VAULT_LOCKED', message: 'No vault is open.' } });
    work.unlocked = false;
    clinic.unlocked = false;
    expect(everyVault(state).question()).toBeNull();
    expect(everyVault(state).locked('No vault is open.')).toEqual({
      type: 'Error',
      payload: { code: 'VAULT_LOCKED', message: 'Every open vault is locked: "Work", "Clinic". Ask the user to unlock one in Conduit.' },
    });
  });
});

describe('a request that reaches no vault', () => {
  it('reads and records no vault, and asks in the name of every open vault', () => {
    const { work, clinic, state } = twoVaults();
    const none = noVault<ReachedVault>(state);
    expect([none.kind, none.unlocked(), none.reached(), none.skipped(), none.record(), none.ref(), none.hasConflict('w1')]).toEqual(['none', null, [], [], null, null, false]);
    expect(none.question()).toEqual({ id: '/v/Work.conduit\ntv-clinic', name: 'Work and Clinic' });
    work.unlocked = false;
    clinic.unlocked = false;
    expect(none.question()).toBeNull();
    expect(none.locked('No vault is open.')).toMatchObject({ payload: { code: 'VAULT_LOCKED', message: expect.stringContaining('Every open vault is locked') } });
  });
});

describe('choosing the vault of a request', () => {
  it('reaches no vault for a request that takes none, even when it names one', () => {
    const { state } = twoVaults();
    const res = chooseRequestVault({ type: 'TerminalExecute', payload: { vault: 'Work' } }, state);
    expect(res.kind === 'reached' && res.vault.kind).toBe('none');
  });

  it('reaches no vault for an optional vault left out, and none while no vault is open', () => {
    const { state, registry } = twoVaults();
    const optional = chooseRequestVault({ type: 'ConnectionOpen', payload: { host: 'h' } }, state);
    expect(optional.kind === 'reached' && optional.vault.kind).toBe('none');
    registry.close('lin-work');
    registry.close('tv-clinic');
    const nothingOpen = chooseRequestVault({ type: 'EntryGetInfo', payload: { id: 'w1' } }, state);
    expect(nothingOpen.kind === 'reached' && nothingOpen.vault.kind).toBe('none');
    expect(nothingOpen.kind === 'reached' && nothingOpen.vault.unlocked()).toBeNull();
  });

  it('covers every open vault for a list with no payload, and reaches a named vault', () => {
    const { state, clinic } = twoVaults();
    const every = chooseRequestVault({ type: 'EntryList' }, state);
    expect(every.kind === 'reached' && every.vault.kind).toBe('every');
    const named = chooseRequestVault({ type: 'EntryGetInfo', payload: { id: 'c1', vault: 'Clinic' } }, state);
    expect(named.kind === 'reached' && named.vault.unlocked()).toBe(clinic);
  });

  it('refuses with the code, message and lock reason of the choice', () => {
    const { state, registry } = twoVaults();
    registry.setLockReason('lin-work', 'open_elsewhere');
    expect(chooseRequestVault({ type: 'EntryGetInfo', payload: { vault: 'Work' } }, state)).toEqual({
      kind: 'refused',
      response: { type: 'Error', payload: { code: 'VAULT_LOCKED', message: OPEN_ELSEWHERE_MESSAGE, reason: 'open_elsewhere' } },
    });
    const missing = chooseRequestVault({ type: 'EntryGetInfo', payload: {} }, state);
    expect(missing.kind === 'refused' && missing.response.payload).toEqual({ code: 'VAULT_REQUIRED', message: expect.stringContaining('Several vaults are open') });
    expect(Object.keys(missing.kind === 'refused' ? (missing.response.payload as object) : {})).toEqual(['code', 'message']);
  });
});

describe('an entry must be in the vault the request names', () => {
  const session = (id: string, vault: { kind: 'personal' | 'team'; vaultId: string } | null, entryId: string | null) => ({
    session_id: id, name: id, connection_type: 'ssh', host: 'h', port: 22, status: 'connected' as const, created_at: 0,
    origin: { vault, entryId, openedBy: MANUAL },
  });

  it('lets through entries of the named vault, and anything for no vault or every vault', () => {
    const { state, named } = twoVaults();
    expect(pairingRefusal({ type: 'EntryGetInfo', payload: { id: 'shared' } }, state, named('tv-clinic'))).toBeNull();
    expect(pairingRefusal({ type: 'EntryGetInfo', payload: { id: 'nope' } }, state, noVault<ReachedVault>(state))).toBeNull();
    expect(pairingRefusal({ type: 'EntryGetInfo', payload: { id: 'nope' } }, state, everyVault<ReachedVault>(state))).toBeNull();
  });

  it('refuses an entry the named vault does not hold', () => {
    const { state, named } = twoVaults();
    expect(pairingRefusal({ type: 'CredentialGet', payload: { id: 'w1' } }, state, named('tv-clinic'))).toEqual({
      type: 'Error',
      payload: { code: 'NOT_FOUND', message: 'No entry with id w1 in the vault "Clinic" (id tv-clinic). List and search results say which vault each entry is in; name that vault.' },
    });
  });

  it('resolves a session to its entry only when it was opened from the named vault', () => {
    const { state, named, registry } = twoVaults();
    const sessions = state.mcpConnections as SessionRegistry;
    sessions.register(session('s-work', { kind: 'personal', vaultId: 'lin-work' }, 'w1'));
    sessions.register(session('s-gone', { kind: 'personal', vaultId: 'lin-old' }, 'shared'));
    sessions.register(session('s-shell', null, null));
    expect(pairingRefusal({ type: 'EntryGetInfo', payload: { id: 's-work' } }, state, named('lin-work'))).toBeNull();
    expect(pairingRefusal({ type: 'EntryGetInfo', payload: { id: 's-work' } }, state, named('tv-clinic'))).toEqual({
      type: 'Error',
      payload: { code: 'WRONG_VAULT', message: 'Session s-work was opened from the vault "Work" (id lin-work), not from "Clinic". Name the vault the session came from.' },
    });
    expect(pairingRefusal({ type: 'EntryGetInfo', payload: { id: 's-gone' } }, state, named('tv-clinic'))).toMatchObject({
      payload: { code: 'WRONG_VAULT', message: expect.stringContaining('opened from a vault that is not open') },
    });
    expect(pairingRefusal({ type: 'EntryGetInfo', payload: { id: 's-shell' } }, state, named('tv-clinic'))).toMatchObject({ payload: { code: 'NOT_FOUND' } });
    registry.close('lin-work');
  });

  it('refuses a memory\'s id to every entry, document and knowledge tool, pointing to memory_list', () => {
    const { state, named } = twoVaults();
    for (const request of [
      { type: 'EntryGetInfo', payload: { id: 'memory-1' } },
      { type: 'EntryGetDocument', payload: { id: 'memory-1' } },
      { type: 'DocumentUpdate', payload: { id: 'memory-1', content: 'x' } },
      { type: 'EntryUpdateNotes', payload: { id: 'memory-1', notes: 'x' } },
      { type: 'KbRead', payload: { article_id: 'memory-1' } },
      { type: 'SecretCreate', payload: { owner_id: 'memory-1' } },
    ]) {
      expect(pairingRefusal(request, state, named('lin-work'))).toEqual({
        type: 'Error',
        payload: { code: 'MEMORY_ENTRY', message: 'memory-1 is a memory. Read memories with memory_list and change them with memory_save and memory_forget.' },
      });
    }
  });

  it('answers locked when the vault locked or blocks reads', () => {
    const { state, named, clinic } = twoVaults();
    const reach = named('tv-clinic');
    clinic.blocked = true;
    expect(pairingRefusal({ type: 'EntryGetInfo', payload: { id: 'c1' } }, state, reach)).toEqual({
      type: 'Error', payload: { code: 'VAULT_LOCKED', message: OPEN_ELSEWHERE_MESSAGE, reason: 'open_elsewhere' },
    });
    clinic.unlocked = false;
    expect(pairingRefusal({ type: 'EntryGetInfo', payload: { id: 'c1' } }, state, reach)).toEqual({
      type: 'Error', payload: { code: 'VAULT_LOCKED', message: 'The vault is locked. Ask the user to unlock it in Conduit.' },
    });
  });
});
