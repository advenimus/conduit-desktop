// @vitest-environment node
// The first start after the update: settings sealed by Conduit 1.0.0, which had no lock on Full auto,
// keep Full auto allowed where it was in use. The real settings, saved chats and scheduled chats, over
// a data folder and a fake OS key store.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSavedChats } from '../../services/chats/saved-chats.js';
import type { ChatEvent } from '../../services/chats/chat-events.js';
import { createScheduledChatsStore } from '../../services/scheduled/scheduled-chats-store.js';
import { fullAutoInChats } from '../../services/ai/full-auto-in-chats.js';
import { rulesTag, type AgentRules } from '../../services/agent-rules-seal.js';
import { sealSecret } from '../../services/secure-store/secure-store.js';
import { fakeSecureStore, type FakeSecureStore } from '../../services/secure-store/__tests__/fake-secure-store.js';

const dataDir = vi.hoisted(() => ({ current: '' }));
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
const settingsWindow = vi.hoisted(() => ({ webContents: { name: 'main window' }, isDestroyed: () => false, setBackgroundColor: () => {} }));

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-carry-over-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ approvalQueue: { denyFromOutside: vi.fn() }, getMainWindow: () => settingsWindow }) },
}));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

const TRUST = { vaultId: 'v1', kind: 'personal', path: '/vaults/work.conduit', grantedAt: 1, accountId: null, usedAt: null };
/** The tag Conduit 1.0.0 itself made for these settings under a key of 32 sevens. */
const OLD_KEY = Buffer.alloc(32, 7);
const EXTERNAL_IN_FULL_AUTO = { allow_external_agents: true, external_agent_mode: 'full_auto', chat_approval_mode: 'ask', trusted_vaults: [TRUST], agent_rules_tag: 'pgvuRVOecKDogkQ5YgFizy-VKvstXADYtVB3CQDm2Is' };

/** The same, by Conduit 1.0.0 again, with both modes at Ask for changes. */
const NOT_IN_SETTINGS = { ...EXTERNAL_IN_FULL_AUTO, external_agent_mode: 'ask_for_changes', chat_approval_mode: 'ask_for_changes', agent_rules_tag: 'SlVNvkdpzgQHvTtMDXooljjyN8zd6XpUoBJGgbjZeWs' };
/** The same, with Full auto as the last chat mode only. */
const LAST_CHAT_IN_FULL_AUTO = { ...EXTERNAL_IN_FULL_AUTO, external_agent_mode: 'ask', chat_approval_mode: 'full_auto', agent_rules_tag: 'odspkDm5Fh5G9jp9CBl6KYlKRuHuTuCGslSpGMYC9aw' };

const CHAT = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const OTHER_CHAT = '7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10';
const SCHEDULED = {
  id: 'f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11',
  ownerId: 'user-2',
  name: 'Backup check',
  instructions: 'Check the backups on nas-01.',
  provider: 'claude',
  model: null,
  effort: null,
  approvalMode: 'full_auto',
  reach: { kind: 'all' },
  memoryOff: false,
  timing: { kind: 'daily', hour: 9, minute: 0 },
  paused: true,
  createdAt: 1,
  since: 1,
  lastRunChatId: null,
};

const settingsFile = () => path.join(dataDir.current, 'settings.json');
const oldKeyFile = () => path.join(dataDir.current, 'agent-rules.key');
const newKeyFile = () => path.join(dataDir.current, 'agent-rules-2.key');

let store: FakeSecureStore;
let keyStoreUsable: boolean;

const storeDeps = (folder: string) => ({ secureStore: store, storeUsable: async () => keyStoreUsable, dir: () => path.join(dataDir.current, folder) });
const savedChats = () => createSavedChats({ ...storeDeps('saved'), now: () => 1 });
const scheduledChats = () => createScheduledChatsStore(storeDeps('scheduled'));

async function saveChat(chatId: string, events: ChatEvent[]) {
  const chats = savedChats();
  chats.begin({ chatId, provider: 'claude', ownerId: 'user-2', createdAt: 1 });
  for (const event of events) await chats.append(chatId, event);
}

const takeNote = async () => handlers.get('agent_rules_note_take')!({});

/** What Conduit 1.0.0 left behind: its settings, and its key sealed by the OS key store. */
async function leftByOldBuild(settings: Record<string, unknown>) {
  fs.writeFileSync(settingsFile(), JSON.stringify({ theme: 'light', ...settings }));
  fs.writeFileSync(oldKeyFile(), await sealSecret(store, JSON.stringify({ v: 1, key: OLD_KEY.toString('base64') })));
}

/** A start of this build, as main.ts begins it. */
async function start() {
  vi.resetModules();
  handlers.clear();
  const settings = await import('../settings.js');
  await settings.checkAgentRules({ secureStore: store, storeUsable: async () => keyStoreUsable, keyFile: settings.agentRulesKeyFile, fullAutoInChats: () => fullAutoInChats(savedChats(), scheduledChats()) });
  settings.registerSettingsHandlers();
  return settings;
}

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-carry-over-'));
  store = fakeSecureStore();
  keyStoreUsable = true;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('the first start after the update', () => {
  it('keeps Full auto allowed where external agents used it, with every other agent setting, and says nothing', async () => {
    await leftByOldBuild(EXTERNAL_IN_FULL_AUTO);
    const kept = { allow_external_agents: true, external_agent_mode: 'full_auto', chat_approval_mode: 'ask', trusted_vaults: [TRUST], full_auto_allowed: true, theme: 'light' };
    expect((await start()).readSettings()).toMatchObject(kept);
    expect(await takeNote()).toBeNull();
    expect(fs.existsSync(oldKeyFile())).toBe(false);

    expect((await start()).readSettings()).toMatchObject(kept);
    expect(await takeNote()).toBeNull();
  });

  it('keeps trust ended that ended while the old key did not open', async () => {
    await leftByOldBuild(EXTERNAL_IN_FULL_AUTO);
    store.decryptFails = true;
    (await start()).endKeptTrust((r) => r.vaultId === 'v1');
    store.decryptFails = false;
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: true, trusted_vaults: [] });
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: true, trusted_vaults: [] });
  });

  it('is the only one that does: the same old file put back later is locked', async () => {
    await leftByOldBuild(EXTERNAL_IN_FULL_AUTO);
    const oldFile = fs.readFileSync(settingsFile());
    await start();
    fs.writeFileSync(settingsFile(), oldFile);
    const { readSettings } = await start();
    expect(readSettings()).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask', trusted_vaults: [], full_auto_allowed: false });
    expect(await takeNote()).toMatchObject({ title: 'Agent settings were reset' });
  });

  it('keeps it allowed where the last chat was in Full auto', async () => {
    await leftByOldBuild(LAST_CHAT_IN_FULL_AUTO);
    expect((await start()).readSettings()).toMatchObject({ chat_approval_mode: 'full_auto', full_auto_allowed: true });
  });

  it('keeps it allowed where a scheduled chat is set to Full auto, whoever made it and even paused', async () => {
    await leftByOldBuild(NOT_IN_SETTINGS);
    await scheduledChats().save([SCHEDULED]);
    expect((await start()).readSettings()).toMatchObject({ external_agent_mode: 'ask_for_changes', full_auto_allowed: true });
  });

  it('keeps it allowed where a saved chat was last in Full auto', async () => {
    await leftByOldBuild(NOT_IN_SETTINGS);
    await saveChat(CHAT, [{ type: 'approval_mode', mode: 'ask' }, { type: 'user_message', text: 'Hello' }, { type: 'approval_mode', mode: 'full_auto' }]);
    expect((await start()).readSettings()).toMatchObject({ full_auto_allowed: true });
  });

  it('locks it where it was not in use, and keeps the other agent settings', async () => {
    await leftByOldBuild(NOT_IN_SETTINGS);
    await scheduledChats().save([{ ...SCHEDULED, approvalMode: 'ask' }]);
    await saveChat(CHAT, [{ type: 'approval_mode', mode: 'full_auto' }, { type: 'user_message', text: 'Hello' }, { type: 'approval_mode', mode: 'ask' }]);
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: true, external_agent_mode: 'ask_for_changes', trusted_vaults: [TRUST], full_auto_allowed: false });
    expect(await takeNote()).toBeNull();
  });

  it.each([
    ['one saved chat', () => path.join(dataDir.current, 'saved', `${CHAT}.chat`)],
    ['other saved chat', () => path.join(dataDir.current, 'saved', `${OTHER_CHAT}.chat`)],
    ['list of scheduled chats', () => path.join(dataDir.current, 'scheduled', 'scheduled-chats')],
  ])('still starts, locked, when the %s cannot be read', async (_what, file) => {
    await leftByOldBuild(NOT_IN_SETTINGS);
    await scheduledChats().save([{ ...SCHEDULED, approvalMode: 'ask' }]);
    for (const chatId of [CHAT, OTHER_CHAT]) await saveChat(chatId, [{ type: 'approval_mode', mode: 'ask' }]);
    fs.chmodSync(file(), 0o000);
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: true, full_auto_allowed: false });
  });

  it.each([
    ['one', CHAT, OTHER_CHAT],
    ['other', OTHER_CHAT, CHAT],
  ])('keeps it allowed where a saved chat was last in Full auto and the %s beside it cannot be read', async (_which, broken, inFullAuto) => {
    await leftByOldBuild(NOT_IN_SETTINGS);
    await saveChat(broken, [{ type: 'approval_mode', mode: 'ask' }]);
    await saveChat(inFullAuto, [{ type: 'approval_mode', mode: 'full_auto' }]);
    fs.chmodSync(path.join(dataDir.current, 'saved', `${broken}.chat`), 0o000);
    expect((await start()).readSettings()).toMatchObject({ full_auto_allowed: true });
  });

  it('looks for use once: a chat found in Full auto at a later start allows nothing', async () => {
    await leftByOldBuild(NOT_IN_SETTINGS);
    await start();
    await scheduledChats().save([SCHEDULED]);
    expect((await start()).readSettings()).toMatchObject({ full_auto_allowed: false });
  });

  it('takes no word from the old file that Full auto is allowed', async () => {
    await leftByOldBuild({ ...NOT_IN_SETTINGS, full_auto_allowed: true });
    expect((await start()).readSettings()).toMatchObject({ full_auto_allowed: false });
  });

  it('takes the old file at its word that Full auto is locked', async () => {
    await leftByOldBuild({ ...EXTERNAL_IN_FULL_AUTO, full_auto_allowed: false });
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: true, full_auto_allowed: false });
  });

  it('locks it and resets the agent settings when the old file was changed outside the app', async () => {
    await leftByOldBuild({ ...NOT_IN_SETTINGS, external_agent_mode: 'full_auto' });
    await scheduledChats().save([SCHEDULED]);
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask', trusted_vaults: [], full_auto_allowed: false });
    expect(await takeNote()).toMatchObject({ title: 'Agent settings were reset' });
    expect(fs.existsSync(oldKeyFile())).toBe(false);
  });

  it('locks it for good when the old key does not open, and has the other agent settings back once it does', async () => {
    await leftByOldBuild(EXTERNAL_IN_FULL_AUTO);
    store.decryptFails = true;
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: false, full_auto_allowed: false });
    store.decryptFails = false;
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: true, trusted_vaults: [TRUST], full_auto_allowed: false });
  });

  it('is done again after a crash between the new key and the new seal', async () => {
    await leftByOldBuild(EXTERNAL_IN_FULL_AUTO);
    fs.writeFileSync(newKeyFile(), await sealSecret(store, JSON.stringify({ v: 1, key: Buffer.alloc(32, 9).toString('base64') })));
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true });
    expect(await takeNote()).toBeNull();
  });

  it('is over after a crash between the new seal and the end of the old key', async () => {
    const key = Buffer.alloc(32, 9);
    const { agent_rules_tag: _, ...values } = { ...NOT_IN_SETTINGS, full_auto_allowed: true };
    await leftByOldBuild({ ...values, agent_rules_tag: rulesTag(key, values as unknown as AgentRules) });
    fs.writeFileSync(newKeyFile(), await sealSecret(store, JSON.stringify({ v: 1, key: key.toString('base64') })));
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: true, trusted_vaults: [TRUST], full_auto_allowed: true });
    expect(await takeNote()).toBeNull();
    expect(fs.existsSync(oldKeyFile())).toBe(false);
  });

  it('locks it for good when no new key can be made, and has the other agent settings back once one can', async () => {
    await leftByOldBuild(EXTERNAL_IN_FULL_AUTO);
    store.encryptFails = true;
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: false, full_auto_allowed: false });
    expect(await takeNote()).toMatchObject({ title: 'Agent settings are paused' });
    store.encryptFails = false;
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: true, trusted_vaults: [TRUST], full_auto_allowed: false });
  });

  it('still starts when the settings file cannot be written, and is done again at the next start', async () => {
    await leftByOldBuild(EXTERNAL_IN_FULL_AUTO);
    fs.chmodSync(settingsFile(), 0o444);
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: true, full_auto_allowed: true });
    expect(fs.existsSync(oldKeyFile())).toBe(true);
    fs.chmodSync(settingsFile(), 0o644);
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: true, full_auto_allowed: true });
    expect(await takeNote()).toBeNull();
    expect(fs.existsSync(oldKeyFile())).toBe(false);
  });

  it('starts as a new install does when the settings file is gone, and the old file put back later is locked', async () => {
    await leftByOldBuild(EXTERNAL_IN_FULL_AUTO);
    const oldFile = fs.readFileSync(settingsFile());
    fs.rmSync(settingsFile());
    await start();
    expect(await takeNote()).toBeNull();
    fs.writeFileSync(settingsFile(), oldFile);
    expect((await start()).readSettings()).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask', full_auto_allowed: false });
  });
});
