// @vitest-environment node
// Full auto is locked until the user allows it in Settings: the real settings and chat requests, the
// real chat host and rules, over a settings file and a fake OS key store.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isSavedEvent, type ChatEvent, type ChatEventEnvelope } from '../../services/chats/chat-events.js';
import type { ProviderChat } from '../../services/chats/chat-host.js';
import { fakeSecureStore, type FakeSecureStore } from '../../services/secure-store/__tests__/fake-secure-store.js';

const dataDir = vi.hoisted(() => ({ current: '' }));
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
const settingsWindow = vi.hoisted(() => ({ webContents: { name: 'main window' }, isDestroyed: () => false, setBackgroundColor: () => {} }));

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-full-auto-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ approvalQueue: { denyFromOutside: vi.fn() }, getMainWindow: () => settingsWindow }) },
}));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));
vi.mock('../../services/chats/app-saved-chats.js', () => ({ appSavedChats: () => ({}) }));

const LOCKED = 'Full auto is locked. Allow it in Settings, Chats and agents.';
const ACT = { toolClass: 'act', vaultId: 'vault-a', assetId: 'entry:web-01' } as const;

const settingsFile = () => path.join(dataDir.current, 'settings.json');
const keyFile = () => path.join(dataDir.current, 'agent-rules-2.key');
const onDisk = () => JSON.parse(fs.readFileSync(settingsFile(), 'utf-8')) as Record<string, unknown>;
const editedWhileClosed = (changes: Record<string, unknown>) => fs.writeFileSync(settingsFile(), JSON.stringify({ ...onDisk(), ...changes }));

let store: FakeSecureStore;
let keyStoreUsable: boolean;

const invoke = async (channel: string, args?: unknown, sender: unknown = settingsWindow.webContents) => handlers.get(channel)!({ sender }, args);
const allowFullAuto = (allowed: unknown, sender?: unknown) => invoke('full_auto_allow_set', { allowed }, sender);
const takeNote = () => invoke('agent_rules_note_take');

/** A start of the app: the settings checked before anything acts on them, then the window's requests. */
async function start() {
  vi.resetModules();
  handlers.clear();
  const settings = await import('../settings.js');
  await settings.checkAgentRules({ secureStore: store, storeUsable: async () => keyStoreUsable, keyFile: settings.agentRulesKeyFile, fullAutoInChats: async () => false });
  settings.registerSettingsHandlers();
  const { chatApprovals } = await import('../../services/chats/chat-approvals.js');
  const { CHAT_IDLE_STOP_MS, ChatHost } = await import('../../services/chats/chat-host.js');
  const { registerChatHandlers } = await import('../chats.js');
  const published: ChatEventEnvelope[] = [];
  let chats = 0;
  let resumed = 0;
  const provider = (emit: (e: ChatEvent) => void): ProviderChat => ({
    send: async (text: string) => {
      emit({ type: 'conversation', id: 'c-1', model: null });
      emit({ type: 'user_message', text, id: 'm-1' });
      emit({ type: 'turn_ended', outcome: 'done' });
    },
    interrupt: async () => {},
    close: () => {},
    suspend: () => {},
    running: false,
  });
  const eventsOf = (chatId: string) => published.flatMap((p) => (p.chatId === chatId ? [p.event] : []));
  const host = new ChatHost(
    { claude: (_id, emit) => provider(emit) },
    (envelope) => published.push(envelope),
    () => `chat-${(chats += 1)}`,
    () => {},
    {
      claude: async (_id, emit) => {
        resumed += 1;
        return provider(emit);
      },
    },
    {
      now: () => 0,
      closeSessions: async () => {},
      reopen: async (chatId) => ({ point: { conversationId: 'c-1', model: null }, saved: eventsOf(chatId).filter(isSavedEvent) }),
    },
    chatApprovals,
  );
  registerChatHandlers({
    host,
    saved: {} as never,
    viewerId: () => null,
    search: {} as never,
    autoDeleteDays: () => 0,
    scrub: () => null,
    removeWorkFolder: () => {},
    now: () => 0,
    lastApprovalMode: () => settings.readSettings().chat_approval_mode,
    rememberApprovalMode: (mode) => settings.writeSettings({ ...settings.readSettings(), chat_approval_mode: mode }),
    fullAutoAllowed: settings.fullAutoAllowed,
  });
  const recordedModes = (chatId: string) => eventsOf(chatId).flatMap((e) => (e.type === 'approval_mode' ? [e.mode] : []));
  return { settings, host, rules: chatApprovals, recordedModes, resumed: () => resumed, idleStopMs: CHAT_IDLE_STOP_MS };
}

const newChat = async (args: Record<string, unknown> = {}) => ((await invoke('chat_start', { provider: 'claude', ...args })) as { chatId: string }).chatId;

const diskIsFull = () =>
  vi.spyOn(fs, 'writeFileSync').mockImplementation(() => {
    throw new Error('disk full');
  });

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-full-auto-'));
  fs.writeFileSync(settingsFile(), JSON.stringify({ theme: 'dark' }));
  store = fakeSecureStore();
  keyStoreUsable = true;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('Full auto in a chat', () => {
  it('is refused while locked, saying where to allow it, and works once the user allows it', async () => {
    const { rules } = await start();
    const chatId = await newChat();

    await expect(invoke('chat_set_approval_mode', { chatId, mode: 'full_auto' })).rejects.toThrow(LOCKED);
    expect(rules.decide(chatId, ACT)).toBe('ask_normal');
    expect(await invoke('chat_approval_mode_last')).toEqual({ mode: 'ask_for_changes' });

    await allowFullAuto(true);
    await invoke('chat_set_approval_mode', { chatId, mode: 'full_auto' });
    expect(rules.decide(chatId, ACT)).toBe('run');
    expect(await invoke('chat_approval_mode_last')).toEqual({ mode: 'full_auto' });
  });

  it('starts as Ask for changes while locked, also when the start names Full auto, and that is the mode it records and remembers', async () => {
    const { host, rules, recordedModes } = await start();
    const chatId = await newChat({ approvalMode: 'full_auto' });
    await host.send(chatId, host.typed('hello'));
    expect(rules.modeOf(chatId)).toBe('ask_for_changes');
    expect(recordedModes(chatId)).toEqual(['ask_for_changes']);
    await allowFullAuto(true);
    expect(await invoke('chat_approval_mode_last')).toEqual({ mode: 'ask_for_changes' });
  });

  it('starts as Ask for changes when Full auto was used last and is locked now', async () => {
    const { rules } = await start();
    await allowFullAuto(true);
    await newChat({ approvalMode: 'full_auto' });
    await allowFullAuto(false);
    expect(await invoke('chat_approval_mode_last')).toEqual({ mode: 'ask_for_changes' });
    expect(rules.modeOf(await newChat())).toBe('ask_for_changes');
  });

  it('carries a saved chat on as Ask for changes while locked, and records it, but keeps Full auto when allowed', async () => {
    const { host, rules, recordedModes } = await start();
    const saved: ChatEvent[] = [{ type: 'approval_mode', mode: 'full_auto' }, { type: 'user_message', text: 'hello', id: 'm-1' }, { type: 'turn_ended', outcome: 'done' }];
    await host.resume('saved-1', 'claude', { conversationId: 'c-1', model: null }, saved);
    expect(rules.decide('saved-1', ACT)).toBe('ask_normal');
    expect(recordedModes('saved-1')).toEqual(['ask_for_changes']);

    await allowFullAuto(true);
    await host.resume('saved-2', 'claude', { conversationId: 'c-2', model: null }, saved);
    expect(rules.decide('saved-2', ACT)).toBe('run');
  });

  it('asks from the next action on when the user locks it while a chat runs in it', async () => {
    const { rules } = await start();
    await allowFullAuto(true);
    const chatId = await newChat({ approvalMode: 'full_auto' });
    expect(rules.decide(chatId, ACT)).toBe('run');
    await allowFullAuto(false);
    expect(rules.modeOf(chatId)).toBe('ask_for_changes');
    expect(rules.decide(chatId, ACT)).toBe('ask_normal');
  });
});

describe('turning "Allow Full auto" off', () => {
  it('moves the open chats in Full auto to Ask for changes at once, and they stay there when it is allowed again', async () => {
    const { host, rules, recordedModes } = await start();
    await allowFullAuto(true);
    const [first, second, asking] = [await newChat({ approvalMode: 'full_auto' }), await newChat({ approvalMode: 'full_auto' }), await newChat({ approvalMode: 'ask' })];
    for (const chatId of [first, second, asking]) await host.send(chatId, host.typed('hello'));

    await allowFullAuto(false);
    expect([first, second, asking].map(recordedModes)).toEqual([['full_auto', 'ask_for_changes'], ['full_auto', 'ask_for_changes'], ['ask']]);
    await allowFullAuto(true);
    expect([first, second, asking].map((id) => rules.modeOf(id))).toEqual(['ask_for_changes', 'ask_for_changes', 'ask']);
  });

  it('does not wake a quiet chat, which goes on as Ask for changes with its next message', async () => {
    const { host, rules, recordedModes, resumed, idleStopMs } = await start();
    await allowFullAuto(true);
    const chatId = await newChat({ approvalMode: 'full_auto' });
    vi.useFakeTimers();
    await host.send(chatId, host.typed('hello'));
    vi.advanceTimersByTime(idleStopMs);
    vi.useRealTimers();

    await allowFullAuto(false);
    expect(resumed()).toBe(0);
    await host.send(chatId, host.typed('and now this'));
    expect(resumed()).toBe(1);
    expect(rules.decide(chatId, ACT)).toBe('ask_normal');
    expect(recordedModes(chatId)).toEqual(['full_auto', 'ask_for_changes']);
  });

  it('moves external agents and the mode of new chats to Ask for changes, also after it is allowed again', async () => {
    const { settings } = await start();
    await allowFullAuto(true);
    await invoke('settings_save', { settings: { ...settings.readSettings(), external_agent_mode: 'full_auto' } });
    await newChat({ approvalMode: 'full_auto' });

    await allowFullAuto(false);
    const moved = { external_agent_mode: 'ask_for_changes', chat_approval_mode: 'ask_for_changes' };
    expect(onDisk()).toMatchObject(moved);
    await allowFullAuto(true);
    expect(settings.readSettings()).toMatchObject(moved);
    expect((await start()).settings.readSettings()).toMatchObject({ ...moved, full_auto_allowed: true });
  });
});

describe('a save of the settings screen while Full auto is locked', () => {
  it('cannot set external agents to it, saying where to allow it, and changes nothing', async () => {
    const { settings } = await start();
    await expect(invoke('settings_save', { settings: { ...settings.readSettings(), external_agent_mode: 'full_auto', theme: 'light' } })).rejects.toThrow(LOCKED);
    expect(onDisk()).toMatchObject({ external_agent_mode: 'ask_for_changes', theme: 'dark' });
  });

  it('cannot make it the mode of new chats either', async () => {
    const { settings } = await start();
    await expect(invoke('settings_save', { settings: { ...settings.readSettings(), chat_approval_mode: 'full_auto' } })).rejects.toThrow(LOCKED);
  });

  it('still saves something else when external agents were already set to it', async () => {
    const first = await start();
    await allowFullAuto(true);
    await invoke('settings_save', { settings: { ...first.settings.readSettings(), external_agent_mode: 'full_auto' } });
    // Its key did not open for one start, so Full auto is locked and the setting itself is kept.
    store.decryptFails = true;
    await start();
    store.decryptFails = false;
    const { settings } = await start();
    await invoke('settings_save', { settings: { ...settings.readSettings(), theme: 'light' } });
    expect(onDisk()).toMatchObject({ external_agent_mode: 'full_auto', full_auto_allowed: false, theme: 'light' });
  });
});

describe('a save of the settings screen that waits for a new key', () => {
  const TRUST = { vaultId: 'v1', kind: 'personal', path: '/vaults/work.conduit', grantedAt: 1, accountId: null, usedAt: null } as const;

  /** Full auto allowed and one vault trusted, in a run whose key does not open, so the next save makes a new one; the key store answers on `answer`. */
  async function saveWaitingForAKey(screen: Record<string, unknown>) {
    await start();
    fs.writeFileSync(keyFile(), 'not a sealed key');
    const { settings } = await start();
    store.encryptFails = true;
    await allowFullAuto(true);
    settings.writeSettings({ ...settings.readSettings(), external_agent_mode: 'full_auto', chat_approval_mode: 'full_auto', trusted_vaults: [TRUST] });
    store.encryptFails = false;
    let answer = () => {};
    const seal = store.encryptStringAsync;
    store.encryptStringAsync = async (plain) => {
      await new Promise<void>((resolve) => { answer = resolve; });
      return seal(plain);
    };
    const saving = invoke('settings_save', { settings: { ...settings.readSettings(), allow_external_agents: true, ...screen } });
    await new Promise((resolve) => setImmediate(resolve));
    return {
      settings,
      finish: async () => {
        store.encryptStringAsync = seal;
        answer();
        await saving;
      },
    };
  }

  it('leaves external agents and new chats out of Full auto when the user locks it in that moment', async () => {
    const { settings, finish } = await saveWaitingForAKey({ theme: 'light' });
    await allowFullAuto(false);
    await finish();
    const locked = { full_auto_allowed: false, external_agent_mode: 'ask_for_changes', chat_approval_mode: 'ask_for_changes', allow_external_agents: true, theme: 'light' };
    expect(settings.readSettings()).toMatchObject(locked);
    expect((await start()).settings.readSettings()).toMatchObject(locked);
  });

  it('keeps what the rest of the app saved in that moment: a vault no longer trusted, a hidden team vault', async () => {
    const { settings, finish } = await saveWaitingForAKey({ theme: 'light' });
    settings.writeSettings({ ...settings.readSettings(), trusted_vaults: [], hidden_team_vaults: ['team-1'] });
    await finish();
    expect(settings.readSettings()).toMatchObject({ trusted_vaults: [], hidden_team_vaults: ['team-1'], theme: 'light', external_agent_mode: 'full_auto', full_auto_allowed: true });
  });
});

describe('"Allow Full auto"', () => {
  const UNTIL_QUIT = { title: 'Full auto is allowed until Conduit quits', message: expect.stringContaining('locked again') };

  it('is not adopted from a file written by hand on a first start, and says the settings were reset', async () => {
    editedWhileClosed({ full_auto_allowed: true });
    const { settings } = await start();
    expect(settings.fullAutoAllowed()).toBe(false);
    expect(settings.readSettings().full_auto_allowed).toBe(false);
    expect(onDisk().full_auto_allowed).toBe(false);
    expect(await takeNote()).toMatchObject({ title: 'Agent settings were reset', message: expect.stringContaining('Full auto is locked') });
  });

  it('is locked until the settings were checked, whatever the file says', async () => {
    await start();
    await allowFullAuto(true);
    vi.resetModules();
    const unchecked = await import('../settings.js');
    expect(unchecked.readSettings().full_auto_allowed).toBe(false);
    expect(unchecked.fullAutoAllowed()).toBe(false);
  });

  it('stays as the user set it across a quit and reopen', async () => {
    await start();
    await allowFullAuto(true);
    expect((await start()).settings.fullAutoAllowed()).toBe(true);
    await allowFullAuto(false);
    expect((await start()).settings.fullAutoAllowed()).toBe(false);
    expect(await takeNote()).toBeNull();
  });

  it('leaves the other agent settings as they were when the user locks it, also after a quit and reopen', async () => {
    const { settings } = await start();
    settings.writeSettings({ ...settings.readSettings(), allow_external_agents: true });
    await allowFullAuto(true);
    await allowFullAuto(false);
    expect((await start()).settings.readSettings()).toMatchObject({ allow_external_agents: true, full_auto_allowed: false });
    expect(await takeNote()).toBeNull();
  });

  it('never changes with a save of the settings screen', async () => {
    const { settings } = await start();
    await invoke('settings_save', { settings: { ...settings.readSettings(), full_auto_allowed: true, theme: 'light' } });
    expect(settings.fullAutoAllowed()).toBe(false);
    expect(onDisk()).toMatchObject({ full_auto_allowed: false, theme: 'light' });

    await allowFullAuto(true);
    await invoke('settings_save', { settings: { ...settings.readSettings(), full_auto_allowed: false } });
    expect(settings.fullAutoAllowed()).toBe(true);
  });

  it('is not turned back on by a save that read the settings before the user locked it', async () => {
    const { settings } = await start();
    await allowFullAuto(true);
    const readBefore = settings.readSettings();
    await allowFullAuto(false);
    settings.writeSettings({ ...readBefore, theme: 'light' });
    expect(settings.fullAutoAllowed()).toBe(false);
    expect((await start()).settings.fullAutoAllowed()).toBe(false);
  });

  it('is not turned on by another program that rewrites the file while Conduit runs', async () => {
    const { settings } = await start();
    editedWhileClosed({ full_auto_allowed: true });
    expect(settings.readSettings().full_auto_allowed).toBe(false);
    settings.updateRecentVaults('/vaults/work.conduit');
    expect(onDisk().full_auto_allowed).toBe(false);
  });

  it('changes only from the main window, and only with a plain yes or no', async () => {
    const { settings } = await start();
    await expect(allowFullAuto(true, { name: 'credential picker' })).rejects.toThrow('Full auto can only be allowed in Settings.');
    await expect(allowFullAuto('yes')).rejects.toThrow('Say whether to allow Full auto.');
    await expect(invoke('full_auto_allow_set')).rejects.toThrow('Say whether to allow Full auto.');
    expect(settings.fullAutoAllowed()).toBe(false);
  });

  it('locks when the settings were changed while Conduit was closed, even if only another setting was', async () => {
    await start();
    await allowFullAuto(true);
    editedWhileClosed({ external_agent_mode: 'full_auto' });
    expect((await start()).settings.fullAutoAllowed()).toBe(false);
    expect(await takeNote()).toMatchObject({ title: 'Agent settings were reset' });
    expect((await start()).settings.fullAutoAllowed()).toBe(false);
  });

  it('locks when the tag, the key file or both are gone', async () => {
    for (const lose of [
      () => editedWhileClosed({ agent_rules_tag: undefined }),
      () => fs.rmSync(keyFile()),
      () => {
        editedWhileClosed({ agent_rules_tag: undefined });
        fs.rmSync(keyFile());
      },
      () => fs.writeFileSync(settingsFile(), '{"full_auto_allowed": tru'),
    ]) {
      await start();
      await allowFullAuto(true);
      lose();
      expect((await start()).settings.fullAutoAllowed()).toBe(false);
    }
  });

  it('locks for good when the key does not open, and gives the other rules back once it does', async () => {
    const first = await start();
    first.settings.writeSettings({ ...first.settings.readSettings(), allow_external_agents: true });
    await allowFullAuto(true);

    store.decryptFails = true;
    expect((await start()).settings.fullAutoAllowed()).toBe(false);
    expect(await takeNote()).toMatchObject({ title: 'Agent settings are paused', message: expect.stringContaining('Full auto stays locked until you allow it again') });

    store.decryptFails = false;
    const back = await start();
    expect(back.settings.fullAutoAllowed()).toBe(false);
    expect(back.settings.readSettings().allow_external_agents).toBe(true);
    expect(await takeNote()).toBeNull();
    expect((await start()).settings.readSettings()).toMatchObject({ allow_external_agents: true, full_auto_allowed: false });
  });

  it('is not a reason to start the rules over when a save of the settings screen names it while the key does not open', async () => {
    const first = await start();
    first.settings.writeSettings({ ...first.settings.readSettings(), allow_external_agents: true });
    store.decryptFails = true;
    const paused = await start();
    await invoke('settings_save', { settings: { ...paused.settings.readSettings(), full_auto_allowed: true, theme: 'light' } });
    expect(paused.settings.fullAutoAllowed()).toBe(false);
    store.decryptFails = false;
    expect((await start()).settings.readSettings()).toMatchObject({ allow_external_agents: true, full_auto_allowed: false, theme: 'light' });
  });

  it('can be allowed again while the key does not open, and is kept under a new key', async () => {
    await start();
    fs.writeFileSync(keyFile(), 'not a sealed key');
    expect((await start()).settings.fullAutoAllowed()).toBe(false);
    await allowFullAuto(true);
    expect((await start()).settings.fullAutoAllowed()).toBe(true);
  });

  it('says nothing when it is kept', async () => {
    await start();
    expect(await allowFullAuto(true)).toBeNull();
  });

  it('says that it lasts until Conduit quits when the key does not open and no new one can be made', async () => {
    await start();
    fs.writeFileSync(keyFile(), 'not a sealed key');
    store.encryptFails = true;
    const { settings } = await start();
    expect(await allowFullAuto(true)).toMatchObject(UNTIL_QUIT);
    expect(settings.fullAutoAllowed()).toBe(true);
    expect((await start()).settings.fullAutoAllowed()).toBe(false);
  });

  it('lasts until Conduit quits where no key store protects secrets, and says so', async () => {
    keyStoreUsable = false;
    const { settings } = await start();
    expect(await allowFullAuto(true)).toMatchObject(UNTIL_QUIT);
    expect(settings.fullAutoAllowed()).toBe(true);
    expect((await start()).settings.fullAutoAllowed()).toBe(false);
    keyStoreUsable = true;
    expect((await start()).settings.fullAutoAllowed()).toBe(false);
  });

  it('is not turned on by an old copy of the settings file put back after the user locked it', async () => {
    await start();
    await allowFullAuto(true);
    const oldCopy = fs.readFileSync(settingsFile());
    await allowFullAuto(false);
    fs.writeFileSync(settingsFile(), oldCopy);
    expect((await start()).settings.fullAutoAllowed()).toBe(false);
  });

  it('is not turned on by an old copy put back after a reset, or after the key did not open', async () => {
    await start();
    await allowFullAuto(true);
    const oldCopy = fs.readFileSync(settingsFile());
    editedWhileClosed({ external_agent_mode: 'full_auto' });
    await start();
    fs.writeFileSync(settingsFile(), oldCopy);
    expect((await start()).settings.fullAutoAllowed()).toBe(false);

    await allowFullAuto(true);
    const laterCopy = fs.readFileSync(settingsFile());
    store.decryptFails = true;
    await start();
    store.decryptFails = false;
    await start();
    fs.writeFileSync(settingsFile(), laterCopy);
    expect((await start()).settings.fullAutoAllowed()).toBe(false);
  });

  it('is not allowed when that cannot be saved', async () => {
    const { settings } = await start();
    diskIsFull();
    await expect(allowFullAuto(true)).rejects.toThrow('disk full');
    expect(settings.fullAutoAllowed()).toBe(false);
  });
});

describe('a lock that is not all the way in place', () => {
  const locksAfter = async (copy: Buffer) => {
    fs.writeFileSync(settingsFile(), copy);
    return !(await start()).settings.fullAutoAllowed();
  };

  async function allowedWithACopy() {
    const { settings } = await start();
    await allowFullAuto(true);
    return { settings, oldCopy: fs.readFileSync(settingsFile()) };
  }

  it('says nothing when all of it worked', async () => {
    await allowedWithACopy();
    expect(await allowFullAuto(false)).toBeNull();
  });

  it('holds until Conduit quits when it cannot be saved, says so, and is saved with the next save', async () => {
    const { settings, oldCopy } = await allowedWithACopy();
    const disk = diskIsFull();
    expect(await allowFullAuto(false)).toMatchObject({ title: 'Full auto is locked until Conduit quits', message: expect.stringContaining('could not save') });
    expect(settings.fullAutoAllowed()).toBe(false);
    disk.mockRestore();

    const key = fs.readFileSync(keyFile());
    settings.writeSettings({ ...settings.readSettings(), theme: 'light' });
    await vi.waitFor(() => expect(fs.readFileSync(keyFile())).not.toEqual(key));
    expect((await start()).settings.readSettings()).toMatchObject({ theme: 'light', full_auto_allowed: false });
    expect(await locksAfter(oldCopy)).toBe(true);
  });

  it('says that an old copy could still allow it when no new key can be made, and makes one with the next save', async () => {
    const { settings, oldCopy } = await allowedWithACopy();
    store.encryptFails = true;
    expect(await allowFullAuto(false)).toMatchObject({ title: 'Full auto is locked', message: expect.stringContaining('older copy') });
    expect(settings.fullAutoAllowed()).toBe(false);

    settings.writeSettings({ ...settings.readSettings(), theme: 'light' });
    expect(await allowFullAuto(false)).toMatchObject({ title: 'Full auto is locked' });
    store.encryptFails = false;
    const key = fs.readFileSync(keyFile());
    settings.writeSettings({ ...settings.readSettings(), theme: 'dark' });
    await vi.waitFor(() => expect(fs.readFileSync(keyFile())).not.toEqual(key));
    expect((await start()).settings.readSettings()).toMatchObject({ theme: 'dark', full_auto_allowed: false });
    expect(await takeNote()).toBeNull();
    expect(await locksAfter(oldCopy)).toBe(true);
  });

  it('makes the new key at the next start when no save came before it', async () => {
    const { settings, oldCopy } = await allowedWithACopy();
    settings.writeSettings({ ...settings.readSettings(), allow_external_agents: true });
    store.encryptFails = true;
    await allowFullAuto(false);
    await start();
    store.encryptFails = false;
    expect((await start()).settings.readSettings()).toMatchObject({ allow_external_agents: true, full_auto_allowed: false });
    expect(await takeNote()).toBeNull();
    expect(await locksAfter(oldCopy)).toBe(true);
  });

  it('is said again at every start until the new key is made, one note a start', async () => {
    await allowedWithACopy();
    store.encryptFails = true;
    await allowFullAuto(false);
    const stillDue = { title: 'Full auto is locked', message: expect.stringContaining('older copy') };
    for (let i = 0; i < 2; i++) {
      await start();
      expect(await takeNote()).toMatchObject(stillDue);
      expect(await takeNote()).toBeNull();
    }
    store.decryptFails = true;
    await start();
    expect(await takeNote()).toMatchObject(stillDue);

    store.decryptFails = false;
    store.encryptFails = false;
    await start();
    expect(await takeNote()).toBeNull();
    await start();
    expect(await takeNote()).toBeNull();
  });

  it('is said in the note about paused settings too, when the key does not open', async () => {
    const { settings } = await allowedWithACopy();
    settings.writeSettings({ ...settings.readSettings(), allow_external_agents: true });
    store.encryptFails = true;
    await allowFullAuto(false);
    store.decryptFails = true;
    await start();
    expect(await takeNote()).toMatchObject({ title: 'Agent settings are paused', message: expect.stringContaining('older copy') });
    expect(await takeNote()).toBeNull();
  });

  it('makes the new key later when the key did not open at the next start', async () => {
    const { oldCopy } = await allowedWithACopy();
    store.encryptFails = true;
    await allowFullAuto(false);
    store.decryptFails = true;
    const paused = await start();
    paused.settings.writeSettings({ ...paused.settings.readSettings(), theme: 'light' });
    store.encryptFails = false;
    store.decryptFails = false;
    await start();
    expect(await locksAfter(oldCopy)).toBe(true);
  });

  it('is said with the note about reset settings too, and finished at the next start', async () => {
    const { oldCopy } = await allowedWithACopy();
    editedWhileClosed({ external_agent_mode: 'full_auto' });
    store.encryptFails = true;
    await start();
    expect(await takeNote()).toMatchObject({ title: 'Agent settings were reset', message: expect.stringContaining('older copy') });
    store.encryptFails = false;
    await start();
    expect(await takeNote()).toBeNull();
    expect(await locksAfter(oldCopy)).toBe(true);
  });
});
