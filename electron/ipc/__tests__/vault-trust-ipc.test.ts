// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PASSWORD = 'verify-trust-password-1';

const dataDir = vi.hoisted(() => ({ current: '' }));
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
const sent = vi.hoisted(() => [] as { channel: string; payload: unknown }[]);
const world = vi.hoisted(() => ({
  open: new Map<string, { id: string; kind: 'personal' | 'team'; lockReason: string | null; vault: { getFilePath(): string; isUnlocked(): boolean; held: string | null } }>(),
}));

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-trust-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({
  AppState: {
    getInstance: () => ({
      approvalQueue: { denyFromOutside: vi.fn() },
      openVaults: { get: (id: string) => world.open.get(id) ?? null },
      backupSlotOf: (vault: { held: string | null }) => ({ currentMasterPassword: vault.held }),
      authService: { hasInitialized: () => true, getAuthState: () => ({ user: { id: 'user-a' } }) },
      getMainWindow: () => ({ isDestroyed: () => false, setBackgroundColor: vi.fn(), webContents: { send: (channel: string, payload: unknown) => sent.push({ channel, payload }) } }),
    }),
  },
}));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
const teamRows = vi.hoisted(() => ({ allowed: true as boolean, fail: false }));
const audit = vi.hoisted(() => ({ logAudit: vi.fn(), recordAudit: vi.fn(async () => undefined) }));
vi.mock('../../services/audit.js', () => audit);
vi.mock('../team-trust-ipc.js', async () => {
  const { createTeamTrust } = await import('../team-trust.js');
  const trust = createTeamTrust({
    account: () => 'me',
    readRows: async () => {
      if (teamRows.fail) throw new Error('offline');
      return { teams: [{ id: 'acme', agent_trust_allowed: teamRows.allowed }], vaults: [{ id: 'tv-1', team_id: 'acme' }, { id: 'tv-2', team_id: 'acme' }] };
    },
  });
  return { teamTrust: () => trust };
});
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

const { agentRulesKeyFile, checkAgentRules, readSettings, registerSettingsHandlers, writeSettings } = await import('../settings.js');
const { registerVaultTrustHandlers, isVaultTrusted, noteAgentUse, VAULT_TRUST_CHANGED_EVENT, VAULT_TRUST_ENDED_EVENT } = await import('../vault-trust.js');
const { teamTrust } = await import('../team-trust-ipc.js');
const { fakeSecureStore } = await import('../../services/secure-store/__tests__/fake-secure-store.js');
registerSettingsHandlers();
registerVaultTrustHandlers();

const call = (channel: string, args?: unknown) => handlers.get(channel)!({}, args);

function personal(id: string, file: string, held: string | null = PASSWORD) {
  world.open.set(id, { id, kind: 'personal', lockReason: null, vault: { getFilePath: () => file, isUnlocked: () => true, held } });
}

function team(id: string) {
  world.open.set(id, { id, kind: 'team', lockReason: null, vault: { getFilePath: () => `/team/${id}.conduit`, isUnlocked: () => true, held: null } });
}

/** Every file under the data folder with its bytes. */
function snapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else out[path.relative(dataDir.current, full)] = fs.readFileSync(full, 'utf-8');
    }
  };
  walk(dataDir.current);
  return out;
}

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-trust-'));
  world.open.clear();
  sent.length = 0;
  teamRows.allowed = true;
  teamRows.fail = false;
  audit.logAudit.mockReset();
  audit.recordAudit.mockReset();
  audit.recordAudit.mockResolvedValue(undefined);
  writeSettings({ ...readSettings(), theme: 'dark' });
  personal('lin-1', path.join(dataDir.current, 'home.conduit'));
});

afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('a vault leaving the list', () => {
  const file = () => path.join(dataDir.current, 'home.conduit');

  it('is no longer trusted once removed from the recent list, in the same step, and the window is told', async () => {
    personal('lin-2', path.join(dataDir.current, 'work.conduit'));
    await call('vault_trust_grant', { vaultId: 'lin-1', password: PASSWORD });
    await call('vault_trust_grant', { vaultId: 'lin-2', password: PASSWORD });
    writeSettings({ ...readSettings(), recent_vaults: [file(), path.join(dataDir.current, 'work.conduit')] });
    sent.length = 0;
    await call('settings_remove_recent_vault', { vaultPath: file() });
    expect(isVaultTrusted('lin-1')).toBe(false);
    expect(isVaultTrusted('lin-2')).toBe(true);
    expect(readSettings().trusted_vaults.map((r) => r.vaultId)).toEqual(['lin-2']);
    expect(readSettings().recent_vaults).toEqual([path.join(dataDir.current, 'work.conduit')]);
    expect(sent.filter((s) => s.channel === VAULT_TRUST_CHANGED_EVENT).at(-1)?.payload).toEqual([expect.objectContaining({ vaultId: 'lin-2' })]);
    expect(sent.some((s) => s.channel === VAULT_TRUST_ENDED_EVENT)).toBe(false);
  });

  it('ends trust of every personal vault when the recent list is cleared; a team vault keeps it', async () => {
    team('tv-1');
    await call('vault_trust_grant', { vaultId: 'lin-1', password: PASSWORD });
    await call('vault_trust_grant', { vaultId: 'tv-1' });
    writeSettings({ ...readSettings(), recent_vaults: [file()] });
    await call('settings_clear_recent_vaults');
    expect(readSettings().trusted_vaults.map((r) => r.vaultId)).toEqual(['tv-1']);
  });
});

describe('granting trust on this computer', () => {
  it('writes nothing new to disk: only the settings file gains the vault record, with no secret in it', async () => {
    const before = snapshot();
    await call('vault_trust_grant', { vaultId: 'lin-1', password: PASSWORD });
    const after = snapshot();
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    for (const file of Object.keys(before)) if (file !== 'settings.json') expect(after[file]).toBe(before[file]);
    const { trusted_vaults: trusted, ...rest } = JSON.parse(after['settings.json']!);
    const { trusted_vaults: _none, ...restBefore } = JSON.parse(before['settings.json']!);
    expect(rest).toEqual(restBefore);
    expect(trusted).toEqual([{ vaultId: 'lin-1', kind: 'personal', path: path.join(dataDir.current, 'home.conduit'), grantedAt: expect.any(Number), accountId: 'user-a', usedAt: null }]);
    expect(after['settings.json']).not.toContain(PASSWORD);
    expect(isVaultTrusted('lin-1')).toBe(true);
  });

  it('with a wrong password changes no byte on disk and trusts nothing', async () => {
    const before = snapshot();
    await expect(call('vault_trust_grant', { vaultId: 'lin-1', password: 'nope' })).rejects.toThrow("That password didn't work.");
    expect(snapshot()).toEqual(before);
    expect(isVaultTrusted('lin-1')).toBe(false);
    expect(sent).toEqual([]);
  });

  it('writes nothing to a team log when a personal vault is not trusted, and refuses a vault that is not open', async () => {
    await expect(call('vault_trust_grant', { vaultId: 'lin-1', password: 'nope' })).rejects.toThrow("That password didn't work.");
    for (const vaultId of ['lin-closed', undefined]) await expect(call('vault_trust_grant', { vaultId, password: PASSWORD })).rejects.toThrow(/open|unlock/i);
    expect(readSettings().trusted_vaults).toEqual([]);
    expect(audit.logAudit).not.toHaveBeenCalled();
    expect(audit.recordAudit).not.toHaveBeenCalled();
  });

  it('tells the window, and lists the trusted vaults', async () => {
    const listed = await call('vault_trust_grant', { vaultId: 'lin-1', password: PASSWORD });
    expect(listed).toEqual([expect.objectContaining({ vaultId: 'lin-1', kind: 'personal' })]);
    expect(await call('vault_trust_list')).toEqual(listed);
    expect(sent).toEqual([{ channel: VAULT_TRUST_CHANGED_EVENT, payload: listed }]);
  });
});

describe('removing trust', () => {
  it('takes one call with no password and leaves no trust record behind', async () => {
    personal('lin-2', path.join(dataDir.current, 'work.conduit'));
    await call('vault_trust_grant', { vaultId: 'lin-1', password: PASSWORD });
    await call('vault_trust_grant', { vaultId: 'lin-2', password: PASSWORD });
    world.open.delete('lin-1');
    const listed = await call('vault_trust_remove', { vaultId: 'lin-1' });
    expect(listed).toEqual([expect.objectContaining({ vaultId: 'lin-2' })]);
    expect(readSettings().trusted_vaults.map((r) => r.vaultId)).toEqual(['lin-2']);
    expect(isVaultTrusted('lin-1')).toBe(false);
    expect(sent.at(-1)).toEqual({ channel: VAULT_TRUST_CHANGED_EVENT, payload: listed });
  });
});

describe('the settings screen', () => {
  it('cannot grant or remove trust by saving the settings', async () => {
    await handlers.get('settings_save')!({}, { settings: { ...readSettings(), trusted_vaults: [{ vaultId: 'lin-9', kind: 'personal', path: '/x.conduit', grantedAt: 1 }] } });
    expect(isVaultTrusted('lin-9')).toBe(false);
    const stale = readSettings();
    await call('vault_trust_grant', { vaultId: 'lin-1', password: PASSWORD });
    await handlers.get('settings_save')!({}, { settings: { ...stale, theme: 'light' } });
    expect(isVaultTrusted('lin-1')).toBe(true);
    expect(readSettings().theme).toBe('light');
  });

  it('reads damaged trust records as none', () => {
    fs.writeFileSync(path.join(dataDir.current, 'settings.json'), JSON.stringify({ trusted_vaults: [{ vaultId: 'lin-1' }, 'x'] }));
    expect(readSettings().trusted_vaults).toEqual([]);
    expect(isVaultTrusted('lin-1')).toBe(false);
  });
});

describe('a team vault', () => {
  it("is trusted with no password once Conduit reads that its team admin allows it, and the team audit log is told", async () => {
    team('tv-1');
    teamRows.allowed = true;
    const listed = await call('vault_trust_grant', { vaultId: 'tv-1' });
    expect(listed).toEqual([{ vaultId: 'tv-1', kind: 'team', path: null, grantedAt: expect.any(Number), accountId: 'user-a', usedAt: null }]);
    expect(audit.recordAudit).toHaveBeenCalledWith(expect.anything(), { action: 'vault_trust_granted', targetType: 'vault', targetId: 'tv-1', teamVaultId: 'tv-1', teamId: 'acme' });
  });

  it("is not trusted when the server refuses the grant's audit row, and the window is told nothing", async () => {
    team('tv-1');
    audit.recordAudit.mockRejectedValueOnce(Object.assign(new Error('the team does not allow agent trust'), { code: '42501' }));
    await expect(call('vault_trust_grant', { vaultId: 'tv-1' })).rejects.toThrow('A team vault can be trusted only when a team admin allows it.');
    expect(isVaultTrusted('tv-1')).toBe(false);
    expect(readSettings().trusted_vaults).toEqual([]);
    expect(sent).toEqual([]);
    expect(audit.logAudit).not.toHaveBeenCalled();
  });

  it('is neither trusted nor saved as trusted before the server took the audit row', async () => {
    team('tv-1');
    let took = (): void => {};
    audit.recordAudit.mockImplementationOnce(() => new Promise<undefined>((resolve) => { took = () => resolve(undefined); }));
    const granting = call('vault_trust_grant', { vaultId: 'tv-1' });
    await vi.waitFor(() => expect(audit.recordAudit).toHaveBeenCalled());
    expect(isVaultTrusted('tv-1')).toBe(false);
    expect(fs.readFileSync(path.join(dataDir.current, 'settings.json'), 'utf-8')).not.toContain('tv-1');
    took();
    await granting;
    expect(isVaultTrusted('tv-1')).toBe(true);
  });

  it('is told to the team audit log as removed when it locked before the trust could be written', async () => {
    team('tv-1');
    audit.recordAudit.mockImplementationOnce(async () => { world.open.delete('tv-1'); return undefined; });
    await expect(call('vault_trust_grant', { vaultId: 'tv-1' })).rejects.toThrow();
    expect(isVaultTrusted('tv-1')).toBe(false);
    expect(audit.logAudit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'vault_trust_removed', targetId: 'tv-1' }));
  });

  it("is not trusted when the grant's audit row cannot reach the server", async () => {
    team('tv-1');
    audit.recordAudit.mockRejectedValueOnce(new Error('offline'));
    await expect(call('vault_trust_grant', { vaultId: 'tv-1' })).rejects.toThrow("Conduit couldn't check your team's agent trust setting. Check your connection and try again.");
    expect(isVaultTrusted('tv-1')).toBe(false);
  });

  it("is refused while its team admin blocks agent trust, even if this computer last read that it was allowed", async () => {
    team('tv-1');
    await teamTrust().refresh();
    teamRows.allowed = false;
    await expect(call('vault_trust_grant', { vaultId: 'tv-1' })).rejects.toThrow('A team vault can be trusted only when a team admin allows it.');
    expect(isVaultTrusted('tv-1')).toBe(false);
    expect(audit.recordAudit).not.toHaveBeenCalled();
  });

  it("is refused when Conduit cannot read the team's setting now", async () => {
    team('tv-1');
    await teamTrust().refresh();
    teamRows.fail = true;
    await expect(call('vault_trust_grant', { vaultId: 'tv-1' })).rejects.toThrow("Conduit couldn't check your team's agent trust setting. Check your connection and try again.");
    expect(isVaultTrusted('tv-1')).toBe(false);
  });

  it("loses its trust here when its team admin turns agent trust off; the window is told and personal trust stays", async () => {
    team('tv-1');
    team('tv-2');
    await call('vault_trust_grant', { vaultId: 'tv-1' });
    await call('vault_trust_grant', { vaultId: 'tv-2' });
    await call('vault_trust_grant', { vaultId: 'lin-1', password: PASSWORD });
    sent.length = 0;
    teamRows.allowed = false;
    await teamTrust().refresh();
    expect(readSettings().trusted_vaults.map((r) => r.vaultId)).toEqual(['lin-1']);
    expect(sent).toEqual([
      { channel: VAULT_TRUST_CHANGED_EVENT, payload: [expect.objectContaining({ vaultId: 'lin-1' })] },
      {
        channel: VAULT_TRUST_ENDED_EVENT,
        payload: { cause: 'lost-rights', vaults: [{ vaultId: 'tv-1', kind: 'team', path: null }, { vaultId: 'tv-2', kind: 'team', path: null }] },
      },
    ]);
    sent.length = 0;
    await teamTrust().refresh();
    expect(sent).toEqual([]);
  });

  it('trust removed with one click goes to the team audit log', async () => {
    team('tv-1');
    await call('vault_trust_grant', { vaultId: 'tv-1' });
    audit.logAudit.mockReset();
  audit.recordAudit.mockReset();
  audit.recordAudit.mockResolvedValue(undefined);
    await call('vault_trust_remove', { vaultId: 'tv-1' });
    expect(isVaultTrusted('tv-1')).toBe(false);
    expect(audit.logAudit).toHaveBeenCalledWith(expect.anything(), { action: 'vault_trust_removed', targetType: 'vault', targetId: 'tv-1', teamVaultId: 'tv-1', teamId: 'acme' });
    audit.logAudit.mockReset();
  audit.recordAudit.mockReset();
  audit.recordAudit.mockResolvedValue(undefined);
    await call('vault_trust_remove', { vaultId: 'lin-1' });
    expect(audit.logAudit).not.toHaveBeenCalled();
  });
});

describe('trust while the key of the agent settings does not open', () => {
  const UNTIL_QUIT = { title: 'Agent settings last until Conduit quits' };
  const SAVED = { vaultId: 'lin-9', kind: 'personal' as const, path: '/vaults/old.conduit', grantedAt: Date.now(), accountId: 'user-a', usedAt: null };
  const takeNote = () => call('agent_rules_note_take');
  const grant = (password = PASSWORD) => call('vault_trust_grant', { vaultId: 'lin-1', password });
  const onDisk = () => fs.readFileSync(path.join(dataDir.current, 'settings.json'), 'utf-8');
  let store: ReturnType<typeof fakeSecureStore>;

  /** Conduit starts again: the agent settings are read from the file and checked. */
  async function nextStart(): Promise<void> {
    await checkAgentRules({ secureStore: store, storeUsable: async () => true, keyFile: agentRulesKeyFile, fullAutoInChats: async () => false });
  }

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    store = fakeSecureStore();
    await nextStart();
    writeSettings({ ...readSettings(), trusted_vaults: [SAVED] });
    store.decryptFails = true;
    await nextStart();
    await takeNote();
  });

  afterEach(() => vi.restoreAllMocks());

  it('lasts across a restart, under a new key, and says nothing', async () => {
    await grant();
    expect(await takeNote()).toBeNull();
    store.decryptFails = false;
    await nextStart();
    expect(readSettings().trusted_vaults.map((r) => r.vaultId)).toEqual(['lin-1']);
    expect(await takeNote()).toBeNull();
  });

  it('says that it lasts until Conduit quits when no new key can be made', async () => {
    store.encryptFails = true;
    await grant();
    expect(isVaultTrusted('lin-1')).toBe(true);
    expect(await takeNote()).toMatchObject(UNTIL_QUIT);
  });

  it('taken away holds at the next start too', async () => {
    store.encryptFails = true;
    await grant();
    await takeNote();
    store.encryptFails = false;
    await call('vault_trust_remove', { vaultId: 'lin-1' });
    expect(await takeNote()).toBeNull();
    store.decryptFails = false;
    await nextStart();
    expect(readSettings().trusted_vaults).toEqual([]);
  });

  it('says so when taking it away does not hold at the next start', async () => {
    store.encryptFails = true;
    await grant();
    await takeNote();
    await call('vault_trust_remove', { vaultId: 'lin-1' });
    expect(isVaultTrusted('lin-1')).toBe(false);
    expect(await takeNote()).toMatchObject(UNTIL_QUIT);
  });

  it('a wrong password leaves the saved settings and their key as they were', async () => {
    const before = snapshot();
    await expect(grant('nope')).rejects.toThrow("That password didn't work.");
    expect(snapshot()).toEqual(before);
    expect(await takeNote()).toBeNull();
  });

  it('trusts nothing when the vault locks while the new key is made', async () => {
    const seal = store.encryptStringAsync;
    store.encryptStringAsync = async (plain) => {
      world.open.clear();
      return seal(plain);
    };
    await expect(grant()).rejects.toThrow();
    expect(readSettings().trusted_vaults).toEqual([]);
  });

  it('an agent using a trusted vault makes no new key and shows no note', async () => {
    store.encryptFails = true;
    await grant();
    await takeNote();
    store.encryptFails = false;
    const kept = JSON.parse(onDisk()).agent_rules_tag;
    const seals = store.seals;
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 60 * 60 * 1000);
    noteAgentUse(['lin-1']);
    expect(readSettings().trusted_vaults[0].usedAt).toBe(Date.now());
    expect(store.seals).toBe(seals);
    expect(JSON.parse(onDisk()).agent_rules_tag).toBe(kept);
    expect(await takeNote()).toBeNull();
  });
});
