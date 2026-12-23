// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PASSWORD = 'verify-trust-password-1';
const DAY = 24 * 60 * 60 * 1000;
const GRANTED = Date.UTC(2026, 11, 3, 9, 0, 0);

const dataDir = vi.hoisted(() => ({ current: '' }));
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
const sent = vi.hoisted(() => [] as { channel: string; payload: unknown }[]);
const locked = vi.hoisted(() => [] as string[]);
const world = vi.hoisted(() => ({
  open: new Map<string, { id: string; kind: 'personal' | 'team'; lockReason: string | null; vault: { getFilePath(): string; isUnlocked(): boolean; held: string | null } }>(),
  user: 'user-a' as string | null,
  initialized: true,
  visible: true,
}));

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-trust-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
  powerMonitor: { on: vi.fn(), removeListener: vi.fn() },
}));
vi.mock('../../services/state.js', () => ({
  AppState: {
    getInstance: () => ({
      approvalQueue: { denyFromOutside: vi.fn() },
      openVaults: { get: (id: string) => world.open.get(id) ?? null },
      backupSlotOf: (vault: { held: string | null }) => ({ currentMasterPassword: vault.held }),
      authService: {
        hasInitialized: () => world.initialized,
        getAuthState: () => ({ user: world.user === null ? null : { id: world.user } }),
      },
      getMainWindow: () => ({
        isDestroyed: () => false,
        isVisible: () => world.visible,
        setBackgroundColor: vi.fn(),
        webContents: { send: (channel: string, payload: unknown) => sent.push({ channel, payload }) },
      }),
    }),
  },
}));
vi.mock('../vault-locks.js', () => ({
  lockOneVault: async (_state: unknown, vaultId: string, cause: string) => {
    locked.push(`${vaultId} ${cause}`);
    return world.open.has(vaultId);
  },
}));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
const teamRows = vi.hoisted(() => ({ account: 'user-a', allowed: true as boolean, fail: false, member: true }));
vi.mock('../team-trust-ipc.js', async () => {
  const { createTeamTrust } = await import('../team-trust.js');
  const teamTrust = createTeamTrust({
    account: () => teamRows.account,
    readRows: async () => {
      if (teamRows.fail) throw new Error('offline');
      if (!teamRows.member) return { teams: [], vaults: [] };
      return { teams: [{ id: 'acme', agent_trust_allowed: teamRows.allowed }], vaults: [{ id: 'tv-1', team_id: 'acme' }] };
    },
  });
  return { teamTrust: () => teamTrust };
});
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

const { agentRulesKeyFile, checkAgentRules, readSettings, registerSettingsHandlers, writeSettings } = await import('../settings.js');
const { fakeSecureStore, keyStoreHangs } = await import('../../services/secure-store/__tests__/fake-secure-store.js');
const { AppState } = await import('../../services/state.js');
const trust = await import('../vault-trust.js');
const { recordVaultFileMoved } = await import('../vault-file-moved.js');
const { teamTrust } = await import('../team-trust-ipc.js');
registerSettingsHandlers();
trust.registerVaultTrustHandlers();

const state = AppState.getInstance();
const call = (channel: string, args?: unknown) => handlers.get(channel)!({}, args);
const trustedIds = () => readSettings().trusted_vaults.map((r) => r.vaultId);

function personal(id: string, file: string) {
  world.open.set(id, { id, kind: 'personal', lockReason: null, vault: { getFilePath: () => file, isUnlocked: () => true, held: PASSWORD } });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(GRANTED);
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-trust-end-'));
  world.open.clear();
  world.user = 'user-a';
  world.initialized = true;
  world.visible = true;
  sent.length = 0;
  locked.length = 0;
  Object.assign(teamRows, { account: `user-a-${Math.random()}`, allowed: true, fail: false, member: true });
  writeSettings({ ...readSettings(), theme: 'dark' });
  personal('lin-1', path.join(dataDir.current, 'home.conduit'));
  personal('lin-2', path.join(dataDir.current, 'work.conduit'));
  await call('vault_trust_grant', { vaultId: 'lin-1', password: PASSWORD });
  await call('vault_trust_grant', { vaultId: 'lin-2', password: PASSWORD });
  sent.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

/** The notice that both personal vaults' trust ended, for `cause`. */
function endedNotice(cause: string) {
  return {
    channel: trust.VAULT_TRUST_ENDED_EVENT,
    payload: { cause, vaults: ['lin-1', 'lin-2'].map((vaultId) => ({ vaultId, kind: 'personal', path: expect.any(String) })) },
  };
}

describe('what trust records', () => {
  it('names the account signed in when it was granted, with no use yet', () => {
    expect(readSettings().trusted_vaults[0]).toEqual({ vaultId: 'lin-1', kind: 'personal', path: path.join(dataDir.current, 'home.conduit'), grantedAt: GRANTED, accountId: 'user-a', usedAt: null });
  });
});

describe('30 days with no agent use', () => {
  it('ends trust when the list is read, and tells the window', async () => {
    vi.setSystemTime(GRANTED + 29 * DAY);
    expect((await call('vault_trust_list')) as unknown[]).toHaveLength(2);
    vi.setSystemTime(GRANTED + 30 * DAY);
    expect(await call('vault_trust_list')).toEqual([]);
    expect(trustedIds()).toEqual([]);
    expect(sent).toEqual([{ channel: trust.VAULT_TRUST_CHANGED_EVENT, payload: [] }, endedNotice('unused')]);
  });

  it('an expired vault is not trusted even before the records are reviewed', () => {
    vi.setSystemTime(GRANTED + 30 * DAY);
    expect(trust.isVaultTrusted('lin-1')).toBe(false);
    expect(trust.trustedVaults()).toEqual([]);
  });

  it('an agent use starts the 30 days again for the vaults it used', async () => {
    vi.setSystemTime(GRANTED + 20 * DAY);
    trust.noteAgentUse(['lin-1']);
    vi.setSystemTime(GRANTED + 49 * DAY);
    expect(((await call('vault_trust_list')) as { vaultId: string }[]).map((r) => r.vaultId)).toEqual(['lin-1']);
    expect(trust.isVaultTrusted('lin-2')).toBe(false);
  });

  it('a review through the clock checks ends it the same way', async () => {
    vi.setSystemTime(GRANTED + 31 * DAY);
    await trust.reviewTrustNow(state);
    expect(trustedIds()).toEqual([]);
    expect(sent).toEqual([{ channel: trust.VAULT_TRUST_CHANGED_EVENT, payload: [] }, endedNotice('unused')]);
  });
});

describe('signing out', () => {
  it('ends trust of every vault on this computer, in local mode too', async () => {
    world.user = null;
    await trust.endAllTrust(state, 'sign-out');
    expect(trustedIds()).toEqual([]);
    expect(sent.at(-1)).toEqual({ channel: trust.VAULT_TRUST_CHANGED_EVENT, payload: [] });
    expect(sent.some((m) => m.channel === trust.VAULT_TRUST_ENDED_EVENT)).toBe(false);
  });

  it('or the account ending on its own, ends trust at the next review', async () => {
    world.user = null;
    expect(trust.isVaultTrusted('lin-1')).toBe(false);
    await trust.reviewTrustNow(state);
    expect(trustedIds()).toEqual([]);
  });

  it('is not judged while the sign-in is still starting', async () => {
    world.initialized = false;
    world.user = null;
    expect(trust.isVaultTrusted('lin-1')).toBe(true);
    await trust.reviewTrustNow(state);
    expect(trustedIds()).toEqual(['lin-1', 'lin-2']);
  });
});

describe('a signal from sync', () => {
  it('ends trust of the vault it names, and only that vault, with a notice naming it and why', async () => {
    await trust.endTrustBy(state, { vaultId: 'lin-2', path: null, cause: 'password-change' });
    expect(trustedIds()).toEqual(['lin-1']);
    expect(sent.at(-1)).toEqual({
      channel: trust.VAULT_TRUST_ENDED_EVENT,
      payload: { cause: 'password-change', vaults: [{ vaultId: 'lin-2', kind: 'personal', path: expect.any(String) }] },
    });
  });

  it('naming a file ends trust of the personal vault trusted at that file', async () => {
    await trust.endTrustBy(state, { vaultId: null, path: path.join(dataDir.current, '.', 'home.conduit'), cause: 'lost-rights' });
    expect(trustedIds()).toEqual(['lin-2']);
  });

  it('that matches no trusted vault changes nothing and tells no one', async () => {
    await trust.endTrustBy(state, { vaultId: 'lin-9', path: null, cause: 'password-change' });
    await trust.endTrustBy(state, { vaultId: null, path: '/elsewhere/home.conduit', cause: 'lost-rights' });
    expect(trustedIds()).toEqual(['lin-1', 'lin-2']);
    expect(sent).toEqual([]);
  });
});

describe('the vault itself when trust ends', () => {
  it('stays open while the window shows', async () => {
    await trust.endTrustBy(state, { vaultId: 'lin-1', path: null, cause: 'password-change' });
    expect(locked).toEqual([]);
  });

  it('locks while the window is closed to the tray, as an untrusted vault would have', async () => {
    world.visible = false;
    await trust.endAllTrust(state, 'unused');
    expect(locked).toEqual(['lin-1 window-close', 'lin-2 window-close']);
  });
});

describe('a team vault', () => {
  const TEAM_RECORD = { vaultId: 'tv-1', kind: 'team' as const, path: null, grantedAt: GRANTED, accountId: 'user-a', usedAt: null };

  beforeEach(() => {
    writeSettings({ ...readSettings(), trusted_vaults: [...readSettings().trusted_vaults, TEAM_RECORD] });
    sent.length = 0;
  });

  it('keeps its trust while the team setting is unknown: not read yet, or a read that failed', async () => {
    expect(teamTrust().answer('tv-1')).toBe('unknown');
    await call('vault_trust_list');
    await trust.reviewTrustNow(state);
    teamRows.fail = true;
    teamRows.allowed = false;
    expect(await teamTrust().refresh()).toBe(false);
    await vi.waitFor(() => expect(teamTrust().answer('tv-1')).toBe('unknown'));
    expect(trustedIds()).toEqual(['lin-1', 'lin-2', 'tv-1']);
    expect(sent).toEqual([]);
  });

  it('ends its trust once a read shows the team admin turned agent trust off, and locks it with the window closed', async () => {
    world.visible = false;
    teamRows.allowed = true;
    await teamTrust().refresh();
    expect(trustedIds()).toEqual(['lin-1', 'lin-2', 'tv-1']);
    teamRows.allowed = false;
    await teamTrust().refresh();
    await vi.waitFor(() => expect(locked).toEqual(['tv-1 window-close']));
    expect(trustedIds()).toEqual(['lin-1', 'lin-2']);
  });

  it('keeps its trust after leaving the team until a read works: not read yet, or a read that failed', async () => {
    teamRows.member = false;
    expect(teamTrust().answer('tv-1')).toBe('unknown');
    await call('vault_trust_list');
    await trust.reviewTrustNow(state);
    teamRows.fail = true;
    expect(await teamTrust().refresh()).toBe(false);
    expect(trustedIds()).toEqual(['lin-1', 'lin-2', 'tv-1']);
    expect(sent).toEqual([]);
  });

  it('ends its trust once a read shows the account left the team or was removed, and locks it with the window closed', async () => {
    world.visible = false;
    await teamTrust().refresh();
    expect(trustedIds()).toEqual(['lin-1', 'lin-2', 'tv-1']);
    teamRows.member = false;
    expect(await teamTrust().refresh()).toBe(true);
    await vi.waitFor(() => expect(locked).toEqual(['tv-1 window-close']));
    expect(trustedIds()).toEqual(['lin-1', 'lin-2']);
    expect(sent.at(-2)?.channel).toBe(trust.VAULT_TRUST_CHANGED_EVENT);
    expect(sent.at(-1)).toEqual({ channel: trust.VAULT_TRUST_ENDED_EVENT, payload: { cause: 'lost-rights', vaults: [{ vaultId: 'tv-1', kind: 'team', path: null }] } });
  });

  it('with the window shown, leaving the team ends its trust and leaves the vault as it was', async () => {
    teamRows.member = false;
    await teamTrust().refresh();
    await vi.waitFor(() => expect(trustedIds()).toEqual(['lin-1', 'lin-2']));
    expect(locked).toEqual([]);
  });
});

describe('trust that ends while the key of the agent settings does not open', () => {
  const TEAM_RECORD = { vaultId: 'tv-1', kind: 'team' as const, path: null, grantedAt: GRANTED, accountId: 'user-a', usedAt: null };
  let store: ReturnType<typeof fakeSecureStore>;

  /** A start of the app, with a key that opens or not. */
  const start = async (opens: boolean) => {
    store.decryptFails = !opens;
    await checkAgentRules({ secureStore: store, storeUsable: async () => true, keyFile: agentRulesKeyFile, fullAutoInChats: async () => false });
  };
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(dataDir.current, 'settings.json'), 'utf-8')) as Record<string, unknown>;

  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    store = fakeSecureStore();
    await start(true);
    await call('vault_trust_grant', { vaultId: 'lin-1', password: PASSWORD });
    writeSettings({ ...readSettings(), allow_external_agents: true, trusted_vaults: [...readSettings().trusted_vaults, TEAM_RECORD] });
    await start(false);
    expect(trustedIds()).toEqual([]);
  });
  afterEach(() => vi.mocked(console.warn).mockRestore());

  it.each<[string, () => unknown]>([
    ['a sign-out', () => trust.endAllTrust(state, 'sign-out')],
    ['a login that ended by itself', () => { world.user = null; return trust.reviewTrustNow(state); }],
    ['a new master password', () => trust.endTrustBy(state, { vaultId: 'lin-1', path: null, cause: 'password-change' })],
    ['a personal vault that is not yours any more', () => trust.endTrustBy(state, { vaultId: null, path: path.join(dataDir.current, 'home.conduit'), cause: 'lost-rights' })],
    ['a team admin who turns agent trust off', async () => { teamRows.allowed = false; await teamTrust().refresh(); }],
    ['a team vault taken off the list', () => trust.endTrustOfRemoved(state, { kind: 'team', teamVaultId: 'tv-1' })],
    ['a personal vault taken off the list', () => trust.endTrustOfRemoved(state, { kind: 'personal', path: path.join(dataDir.current, 'home.conduit') })],
    ['a cleared list', () => trust.endTrustOfRemoved(state, { kind: 'personal', path: null })],
  ])('stays ended once the key opens again, and the other agent settings come back: %s', async (_way, end) => {
    const { agent_rules_tag: tag, trusted_vaults: kept } = onDisk();
    await end();
    expect(onDisk()).toMatchObject({ trust_ended: true, agent_rules_tag: tag, trusted_vaults: kept });
    await start(false);
    writeSettings({ ...readSettings(), theme: 'light' });
    expect(onDisk().trust_ended).toBe(true);

    world.user = 'user-a';
    await start(true);
    expect(readSettings()).toMatchObject({ trusted_vaults: [], allow_external_agents: true });
    expect(onDisk()).toMatchObject({ trusted_vaults: [], allow_external_agents: true });
    expect(onDisk()).not.toHaveProperty('trust_ended');
    await start(true);
    expect(readSettings()).toMatchObject({ trusted_vaults: [], allow_external_agents: true });
  });

  it('stays ended when the user removes a vault they trusted again for this run only', async () => {
    store.encryptFails = true;
    await call('vault_trust_grant', { vaultId: 'lin-1', password: PASSWORD });
    expect(onDisk()).not.toHaveProperty('trust_ended');
    await call('vault_trust_remove', { vaultId: 'lin-1' });
    await start(true);
    expect(trustedIds()).toEqual([]);
  });

  const fileOf = (name: string) => path.join(dataDir.current, name);

  it.each<[string, () => unknown]>([
    ['taken off the list', () => trust.endTrustOfRemoved(state, { kind: 'personal', path: fileOf('house.conduit') })],
    ['refused as not yours any more', () => trust.endTrustBy(state, { vaultId: null, path: fileOf('house.conduit'), cause: 'lost-rights' })],
  ])('stays ended for a vault renamed in that run and then %s', async (_what, end) => {
    recordVaultFileMoved(fileOf('home.conduit'), fileOf('house.conduit'));
    await end();
    await start(true);
    expect(readSettings()).toMatchObject({ trusted_vaults: [], allow_external_agents: true });
  });

  it('stays as it was when a vault that was not trusted is renamed', async () => {
    recordVaultFileMoved(fileOf('other.conduit'), fileOf('another.conduit'));
    expect(onDisk()).not.toHaveProperty('trust_ended');
    await start(true);
    expect(trustedIds()).toEqual(['lin-1', 'tv-1']);
  });

  it('ends at once when the user takes it away, though the key store has not answered yet', async () => {
    store.encryptFails = true;
    await call('vault_trust_grant', { vaultId: 'lin-1', password: PASSWORD });
    store.encryptFails = false;
    const answer = keyStoreHangs(store);
    const removing = call('vault_trust_remove', { vaultId: 'lin-1' });
    expect(trustedIds()).toEqual([]);
    answer();
    await removing;
    await start(true);
    expect(trustedIds()).toEqual([]);
  });

  it('is not said to have ended when nothing ended it', async () => {
    await trust.reviewTrustNow(state);
    await teamTrust().refresh();
    await trust.endTrustBy(state, { vaultId: 'lin-9', path: null, cause: 'password-change' });
    trust.endTrustOfRemoved(state, { kind: 'personal', path: '/elsewhere/home.conduit' });
    expect(onDisk()).not.toHaveProperty('trust_ended');
    await start(true);
    expect(trustedIds()).toEqual(['lin-1', 'tv-1']);
  });

  it('ends one unused vault at the start whose key opens, and leaves the others trusted', async () => {
    vi.setSystemTime(GRANTED + 20 * DAY);
    await start(true);
    trust.noteAgentUse(['tv-1']);
    await start(false);
    vi.setSystemTime(GRANTED + 31 * DAY);
    await trust.reviewTrustNow(state);
    await start(true);
    await trust.reviewTrustNow(state);
    expect(trustedIds()).toEqual(['tv-1']);
  });

  it('leaves no word behind when the user starts the agent settings over with a new key', async () => {
    await trust.endAllTrust(state, 'sign-out');
    await call('vault_trust_grant', { vaultId: 'lin-2', password: PASSWORD });
    expect(onDisk()).not.toHaveProperty('trust_ended');
    await start(true);
    expect(trustedIds()).toEqual(['lin-2']);
  });
});
