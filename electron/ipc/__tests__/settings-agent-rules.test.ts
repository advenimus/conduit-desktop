// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = vi.hoisted(() => ({ current: '' }));
const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-agent-rules-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ approvalQueue: { denyFromOutside: vi.fn() }, getMainWindow: () => null }) },
}));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

import { readKeyStore } from '../../services/secure-store/key-store.js';
import { fakeSecureStore, keyStoreHangs, type FakeSecureStore } from '../../services/secure-store/__tests__/fake-secure-store.js';

type SettingsModule = typeof import('../settings.js');

/** A start of the app: the settings module as a new process loads it. */
async function start(): Promise<SettingsModule> {
  vi.resetModules();
  handlers.clear();
  const settings = await import('../settings.js');
  settings.registerSettingsHandlers();
  return settings;
}

const file = () => path.join(dataDir.current, 'settings.json');
const onDisk = () => JSON.parse(fs.readFileSync(file(), 'utf-8')) as Record<string, unknown>;

/** Another program on the computer rewrites the settings file while Conduit runs. */
function writtenFromOutside(changes: Record<string, unknown>) {
  fs.writeFileSync(file(), JSON.stringify({ ...onDisk(), ...changes }));
}

const TRUST = { vaultId: 'v1', kind: 'personal', path: '/vaults/work.conduit', grantedAt: 1, accountId: null, usedAt: null };

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-agent-rules-'));
  fs.writeFileSync(file(), JSON.stringify({ theme: 'dark', allow_external_agents: false, external_agent_mode: 'ask_for_changes', trusted_vaults: [] }));
});

afterEach(() => {
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe('the settings that decide what agents may do', () => {
  it('stay as the app loaded them when another program rewrites the file', async () => {
    const { readSettings } = await start();
    expect(readSettings()).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask_for_changes', trusted_vaults: [] });

    writtenFromOutside({ allow_external_agents: true, external_agent_mode: 'full_auto', trusted_vaults: [TRUST], chat_approval_mode: 'full_auto', theme: 'light' });

    const read = readSettings();
    expect(read).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask_for_changes', trusted_vaults: [] });
    expect(read.chat_approval_mode).toBeUndefined();
    // Other settings are still read from the file.
    expect(read.theme).toBe('light');
  });

  it('change through the settings screen, and are kept across a quit and reopen', async () => {
    const first = await start();
    await handlers.get('settings_save')!({}, { settings: { ...first.readSettings(), allow_external_agents: true, external_agent_mode: 'ask' } });
    expect(first.readSettings()).toMatchObject({ allow_external_agents: true, external_agent_mode: 'ask' });

    const reopened = await start();
    expect(reopened.readSettings()).toMatchObject({ allow_external_agents: true, external_agent_mode: 'ask' });
  });

  it("change through the app's own writes, such as a trust grant", async () => {
    const { readSettings, writeSettings } = await start();
    writeSettings({ ...readSettings(), trusted_vaults: [TRUST] as never });
    expect(readSettings().trusted_vaults).toEqual([TRUST]);
  });

  it('are written back as held when the app saves anything else', async () => {
    const { readSettings, updateRecentVaults } = await start();
    readSettings();
    writtenFromOutside({ allow_external_agents: true, external_agent_mode: 'full_auto' });
    updateRecentVaults('/vaults/work.conduit');
    expect(onDisk()).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask_for_changes', recent_vaults: ['/vaults/work.conduit'] });
  });
});

describe('the agent settings across a quit, sealed with a key the OS key store holds', () => {
  let store: FakeSecureStore;
  let keyStoreUsable: boolean;

  /** A start of the app that checks the agent settings before anything acts on them, as main.ts does. */
  async function checkedStart(): Promise<SettingsModule> {
    const settings = await start();
    await settings.checkAgentRules({ secureStore: store, storeUsable: async () => keyStoreUsable && (await readKeyStore(store, 'linux')).usable, keyFile: settings.agentRulesKeyFile, fullAutoInChats: async () => false });
    return settings;
  }

  const takeNote = () => handlers.get('agent_rules_note_take')!({});
  const WIDE = { allow_external_agents: true, external_agent_mode: 'full_auto', trusted_vaults: [TRUST], chat_approval_mode: 'full_auto' };
  const SAFE = { allow_external_agents: false, external_agent_mode: 'ask', trusted_vaults: [], chat_approval_mode: 'ask' };

  /** Another program edits the file while Conduit is closed. */
  function editedWhileClosed(changes: Record<string, unknown>) {
    fs.writeFileSync(file(), JSON.stringify({ ...onDisk(), ...changes }));
  }

  beforeEach(() => {
    store = fakeSecureStore();
    keyStoreUsable = true;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => vi.restoreAllMocks());

  it('adopts rules that widen nothing on the first start that seals them, saying nothing, and keeps them after', async () => {
    editedWhileClosed({ external_agent_mode: 'ask_for_changes', chat_approval_mode: 'ask_for_changes' });
    const first = await checkedStart();
    expect(first.readSettings()).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask_for_changes', trusted_vaults: [], chat_approval_mode: 'ask_for_changes' });
    expect(await takeNote()).toBeNull();
    expect(typeof onDisk().agent_rules_tag).toBe('string');
    expect(fs.existsSync(path.join(dataDir.current, 'agent-rules-2.key'))).toBe(true);

    const reopened = await checkedStart();
    expect(reopened.readSettings()).toMatchObject({ external_agent_mode: 'ask_for_changes', chat_approval_mode: 'ask_for_changes' });
    expect(await takeNote()).toBeNull();
  });

  it('keep a copy of a damaged file, which the check at start writes over', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const damaged = '{"theme":"dark","recent_vaults":["/vaults/wo';
    fs.writeFileSync(file(), damaged);
    const first = await checkedStart();
    expect(first.readSettings()).toMatchObject({ allow_external_agents: false, trusted_vaults: [] });
    first.updateRecentVaults('/vaults/work.conduit');
    expect(fs.readFileSync(`${file()}.damaged`, 'utf-8')).toBe(damaged);
  });

  it('resets widened rules with no tag and no key, which no released version wrote, and says so once', async () => {
    editedWhileClosed(WIDE);
    const first = await checkedStart();
    expect(first.readSettings()).toMatchObject(SAFE);
    expect(await takeNote()).toMatchObject({ title: 'Agent settings were reset', message: expect.stringContaining('changed while Conduit was closed') });
    expect(onDisk()).toMatchObject(SAFE);

    const reopened = await checkedStart();
    expect(reopened.readSettings()).toMatchObject(SAFE);
    expect(await takeNote()).toBeNull();
  });

  it('resets widened rules written after the key file and the tag were both removed', async () => {
    const first = await checkedStart();
    first.writeSettings({ ...first.readSettings(), allow_external_agents: true });
    fs.rmSync(path.join(dataDir.current, 'agent-rules-2.key'));
    const { agent_rules_tag: _tag, ...untagged } = onDisk();
    fs.writeFileSync(file(), JSON.stringify({ ...untagged, ...WIDE }));

    expect((await checkedStart()).readSettings()).toMatchObject(SAFE);
    expect(await takeNote()).toMatchObject({ message: expect.stringContaining('changed while Conduit was closed') });
  });

  it('keeps what the user saves across a quit and reopen', async () => {
    const first = await checkedStart();
    await handlers.get('settings_save')!({}, { settings: { ...first.readSettings(), allow_external_agents: true, external_agent_mode: 'ask' } });
    first.writeSettings({ ...first.readSettings(), trusted_vaults: [TRUST] as never });

    const reopened = await checkedStart();
    expect(reopened.readSettings()).toMatchObject({ allow_external_agents: true, external_agent_mode: 'ask', trusted_vaults: [TRUST] });
    expect(await takeNote()).toBeNull();
  });

  it('goes back to the rules that ask most when the file was changed while Conduit was closed, and says so once', async () => {
    await checkedStart();
    editedWhileClosed(WIDE);

    const reopened = await checkedStart();
    expect(reopened.readSettings()).toMatchObject(SAFE);
    expect(await takeNote()).toMatchObject({ title: 'Agent settings were reset', message: expect.stringContaining('changed while Conduit was closed') });
    expect(await takeNote()).toBeNull();
    expect(onDisk()).toMatchObject(SAFE);
    expect(onDisk().theme).toBe('dark');

    const again = await checkedStart();
    expect(again.readSettings()).toMatchObject(SAFE);
    expect(await takeNote()).toBeNull();
  });

  it('counts rules whose tag was removed, or whose key file was removed, as changed', async () => {
    const first = await checkedStart();
    first.writeSettings({ ...first.readSettings(), allow_external_agents: true });
    const { agent_rules_tag: _tag, ...untagged } = onDisk();
    fs.writeFileSync(file(), JSON.stringify(untagged));
    expect((await checkedStart()).readSettings()).toMatchObject(SAFE);

    const later = await checkedStart();
    later.writeSettings({ ...later.readSettings(), allow_external_agents: true });
    fs.rmSync(path.join(dataDir.current, 'agent-rules-2.key'));
    editedWhileClosed({ external_agent_mode: 'full_auto' });
    expect((await checkedStart()).readSettings()).toMatchObject(SAFE);
    expect(await takeNote()).toMatchObject({ title: 'Agent settings were reset' });
  });

  it.each([
    ['decryptFails', 'with a new key'],
    ['noKeyThisStart', 'until Conduit quits'],
    ['publicKeyThisStart', 'until Conduit quits'],
  ] as const)('uses the rules that ask most for a start whose key does not open (%s), and keeps the saved ones for when it does', async (why, changing) => {
    const first = await checkedStart();
    first.writeSettings({ ...first.readSettings(), allow_external_agents: true, trusted_vaults: [TRUST] as never });
    const sealed = onDisk();
    const keyBefore = fs.readFileSync(path.join(dataDir.current, 'agent-rules-2.key'));

    store[why] = true;
    const paused = await checkedStart();
    expect(paused.readSettings()).toMatchObject(SAFE);
    const note = await takeNote();
    expect(note).toMatchObject({ title: 'Agent settings are paused', message: expect.stringContaining('could not open the key') });
    expect(note).toMatchObject({ message: expect.stringContaining(changing) });
    // The app's own writes in this run leave the saved rules, their tag and the key as they were.
    paused.updateRecentVaults('/vaults/work.conduit');
    paused.writeSettings({ ...paused.readSettings(), theme: 'light' });
    expect(onDisk()).toMatchObject({ allow_external_agents: true, trusted_vaults: [TRUST], agent_rules_tag: sealed.agent_rules_tag, theme: 'light' });
    expect(fs.readFileSync(path.join(dataDir.current, 'agent-rules-2.key'))).toEqual(keyBefore);

    store[why] = false;
    const back = await checkedStart();
    expect(back.readSettings()).toMatchObject({ allow_external_agents: true, trusted_vaults: [TRUST] });
    expect(await takeNote()).toBeNull();
  });

  it('starts the rules over with a new key when the user saves other agent rules while the key does not open', async () => {
    const first = await checkedStart();
    first.writeSettings({ ...first.readSettings(), allow_external_agents: true });
    // The key can never open again (the keychain item that sealed it is gone).
    fs.writeFileSync(path.join(dataDir.current, 'agent-rules-2.key'), 'not a sealed key');

    const paused = await checkedStart();
    expect(paused.readSettings()).toMatchObject(SAFE);
    await handlers.get('settings_save')!({}, { settings: { ...paused.readSettings(), external_agent_mode: 'ask_for_changes' } });

    const reopened = await checkedStart();
    expect(reopened.readSettings()).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask_for_changes' });
    expect(await takeNote()).toBeNull();
  });

  it('takes rights away at once while the new key is still being made, keeps that after, and gives none before', async () => {
    await checkedStart();
    fs.writeFileSync(path.join(dataDir.current, 'agent-rules-2.key'), 'not a sealed key');
    const paused = await checkedStart();
    const save = (changes: Record<string, unknown>) => handlers.get('settings_save')!({}, { settings: { ...paused.readSettings(), ...changes } });
    store.encryptFails = true;
    await save({ allow_external_agents: true, external_agent_mode: 'ask_for_changes' });
    store.encryptFails = false;

    const answer = keyStoreHangs(store);
    const lesser = save({ allow_external_agents: false, external_agent_mode: 'ask', theme: 'light' });
    expect(paused.readSettings()).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask', theme: 'light' });
    answer();
    expect(await lesser).toBeNull();

    const reopened = await checkedStart();
    expect(reopened.readSettings()).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask', theme: 'light' });
    expect(await takeNote()).toBeNull();
  });

  it('keeps the rights that are left when some are taken away while the key does not open', async () => {
    await checkedStart();
    fs.writeFileSync(path.join(dataDir.current, 'agent-rules-2.key'), 'not a sealed key');
    const paused = await checkedStart();
    const save = (changes: Record<string, unknown>) => handlers.get('settings_save')!({}, { settings: { ...paused.readSettings(), ...changes } });
    store.encryptFails = true;
    await save({ allow_external_agents: true, external_agent_mode: 'ask_for_changes' });
    store.encryptFails = false;
    expect(await save({ external_agent_mode: 'ask' })).toBeNull();

    expect((await checkedStart()).readSettings()).toMatchObject({ allow_external_agents: true, external_agent_mode: 'ask' });
    expect(await takeNote()).toBeNull();
  });

  it('keeps its key when the user changes the rules while it opens, and makes no new one', async () => {
    const settings = await checkedStart();
    const keyFile = path.join(dataDir.current, 'agent-rules-2.key');
    const before = fs.readFileSync(keyFile);
    const save = (changes: Record<string, unknown>) => handlers.get('settings_save')!({}, { settings: { ...settings.readSettings(), ...changes } });
    expect(await save({ allow_external_agents: true })).toBeNull();
    expect(await save({ allow_external_agents: false, external_agent_mode: 'ask' })).toBeNull();
    expect(fs.readFileSync(keyFile)).toEqual(before);
    expect((await checkedStart()).readSettings()).toMatchObject({ allow_external_agents: false, external_agent_mode: 'ask' });
    expect(await takeNote()).toBeNull();
  });

  it.each([
    ['external agents turned on', { allow_external_agents: true }],
    ['a mode that asks less', { external_agent_mode: 'ask_for_changes' }],
  ])('gives rights only once the new key is made: %s', async (_what, changes) => {
    await checkedStart();
    fs.writeFileSync(path.join(dataDir.current, 'agent-rules-2.key'), 'not a sealed key');
    const paused = await checkedStart();
    const answer = keyStoreHangs(store);
    const saving = handlers.get('settings_save')!({}, { settings: { ...paused.readSettings(), ...changes } });
    expect(paused.readSettings()).toMatchObject(SAFE);
    answer();
    await saving;
    expect(paused.readSettings()).toMatchObject(changes);
  });

  it('says that a changed agent setting lasts until Conduit quits when no key can keep it, and nothing about any other save', async () => {
    const save = (changes: Record<string, unknown>, settings: SettingsModule) => handlers.get('settings_save')!({}, { settings: { ...settings.readSettings(), ...changes } });
    expect(await save({ allow_external_agents: true }, await checkedStart())).toBeNull();
    fs.writeFileSync(path.join(dataDir.current, 'agent-rules-2.key'), 'not a sealed key');
    store.encryptFails = true;
    const paused = await checkedStart();
    expect(await save({ theme: 'light' }, paused)).toBeNull();
    expect(await save({ allow_external_agents: true }, paused)).toMatchObject({ title: 'Agent settings last until Conduit quits' });
    expect(await save({ theme: 'dark' }, paused)).toBeNull();
    store.encryptFails = false;
    expect(await save({ external_agent_mode: 'ask_for_changes' }, paused)).toBeNull();
    expect((await checkedStart()).readSettings()).toMatchObject({ allow_external_agents: true, external_agent_mode: 'ask_for_changes' });
  });

  it('leaves rules a key store sealed before in place when the key store is not up at a start (a keyring that starts after Conduit), and never replaces the key', async () => {
    const first = await checkedStart();
    first.writeSettings({ ...first.readSettings(), allow_external_agents: true, trusted_vaults: [TRUST] as never });
    const sealed = onDisk();
    const keyFile = path.join(dataDir.current, 'agent-rules-2.key');
    const keyBefore = fs.readFileSync(keyFile);

    keyStoreUsable = false;
    const paused = await checkedStart();
    expect(paused.readSettings()).toMatchObject(SAFE);
    expect(await takeNote()).toMatchObject({ title: 'Agent settings are paused' });
    expect(onDisk()).toMatchObject({ allow_external_agents: true, trusted_vaults: [TRUST], agent_rules_tag: sealed.agent_rules_tag });
    await handlers.get('settings_save')!({}, { settings: { ...paused.readSettings(), external_agent_mode: 'ask_for_changes' } });
    expect(onDisk()).toMatchObject({ allow_external_agents: true, trusted_vaults: [TRUST], agent_rules_tag: sealed.agent_rules_tag });
    expect(fs.readFileSync(keyFile)).toEqual(keyBefore);

    keyStoreUsable = true;
    const back = await checkedStart();
    expect(back.readSettings()).toMatchObject({ allow_external_agents: true, trusted_vaults: [TRUST] });
    expect(await takeNote()).toBeNull();
  });

  it('keeps the rules only until Conduit quits where no key store protects secrets, and says so', async () => {
    keyStoreUsable = false;
    editedWhileClosed(WIDE);
    const first = await checkedStart();
    expect(first.readSettings()).toMatchObject(SAFE);
    expect(await takeNote()).toMatchObject({ message: expect.stringContaining("can't use a system keychain or keyring") });
    expect(onDisk()).toMatchObject(SAFE);
    expect(onDisk().agent_rules_tag).toBeUndefined();
    expect(fs.existsSync(path.join(dataDir.current, 'agent-rules-2.key'))).toBe(false);

    await handlers.get('settings_save')!({}, { settings: { ...first.readSettings(), allow_external_agents: true } });
    expect(first.readSettings().allow_external_agents).toBe(true);
    expect((await checkedStart()).readSettings()).toMatchObject(SAFE);
  });

  it('says nothing where no key store protects secrets when the file holds no more than a new install', async () => {
    keyStoreUsable = false;
    await checkedStart();
    expect(await takeNote()).toBeNull();
  });

  it('keeps the dev and production data folders apart: a tag from one does not pass in the other', async () => {
    const prod = dataDir.current;
    await checkedStart();
    const dev = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-agent-rules-dev-'));
    dataDir.current = dev;
    fs.writeFileSync(file(), JSON.stringify({ theme: 'dark', allow_external_agents: false, external_agent_mode: 'ask_for_changes', trusted_vaults: [] }));
    const devApp = await checkedStart();
    devApp.writeSettings({ ...devApp.readSettings(), allow_external_agents: true });
    const devTagged = onDisk();

    dataDir.current = prod;
    fs.writeFileSync(file(), JSON.stringify({ ...onDisk(), allow_external_agents: true, agent_rules_tag: devTagged.agent_rules_tag }));
    expect((await checkedStart()).readSettings()).toMatchObject(SAFE);
    fs.rmSync(dev, { recursive: true, force: true });
  });
});
