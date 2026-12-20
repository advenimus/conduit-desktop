import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { acceleratorsOf, appMenuTemplate, INITIAL_MENU_STATE, KEYS, type AppMenuInput, type AppMenuState } from '../app-menu.js';

type Item = MenuItemConstructorOptions;

function build(over: Partial<AppMenuState> = {}, mac = true, devViewItems: Item[] = []) {
  const send = vi.fn();
  const openHelp = vi.fn();
  const input: AppMenuInput = { mac, appName: 'Conduit', state: { ...INITIAL_MENU_STATE, ...over }, send, openHelp, devViewItems };
  return { template: appMenuTemplate(input), send, openHelp };
}

const submenu = (items: Item[], label: string): Item[] => (items.find((i) => i.label === label)?.submenu ?? []) as Item[];
const item = (items: Item[], menu: string, label: string): Item => {
  const found = submenu(items, menu).find((i) => i.label === label);
  if (!found) throw new Error(`${menu} > ${label} is missing`);
  return found;
};

describe('the menu bar', () => {
  it('has an app menu on a Mac and not elsewhere', () => {
    expect(build({}, true).template.map((m) => m.label)).toEqual(['Conduit', 'File', 'Edit', 'View', 'Tools', 'Window', 'Help']);
    expect(build({}, false).template.map((m) => m.label)).toEqual(['File', 'Edit', 'View', 'Tools', 'Window', 'Help']);
  });

  it('lists Settings once on a Mac, in the app menu, and in File elsewhere', () => {
    const settingsIn = (t: Item[]) => t.filter((m) => submenu(t, m.label as string).some((i) => i.label === 'Settings')).map((m) => m.label);
    expect(settingsIn(build({}, true).template)).toEqual(['Conduit']);
    expect(settingsIn(build({}, false).template)).toEqual(['File']);
  });

  it('puts About and Check for Updates in the app menu on a Mac and in Help elsewhere', () => {
    const mac = build({}, true).template;
    expect(submenu(mac, 'Conduit').map((i) => i.label).slice(0, 2)).toEqual(['About Conduit', 'Check for updates...']);
    expect(submenu(mac, 'Help').some((i) => i.label === 'About Conduit')).toBe(false);
    const other = build({}, false).template;
    expect(submenu(other, 'Help').map((i) => i.label)).toEqual(expect.arrayContaining(['About Conduit', 'Check for updates...']));
  });

  it('offers the downloaded update in place of the check', () => {
    const { template, send } = build({ updateVersion: '0.19.1' }, true);
    const restart = item(template, 'Conduit', 'Restart to update to v0.19.1');
    (restart.click as () => void)();
    expect(send).toHaveBeenCalledWith('install-update');
    expect(submenu(template, 'Conduit').some((i) => i.label === 'Check for updates...')).toBe(false);
  });
});

describe('chats in the menus', () => {
  it('starts a chat with Cmd+N and moves Quick Connect to Cmd+Shift+K', () => {
    const { template, send } = build();
    expect(item(template, 'File', 'New chat').accelerator).toBe('CmdOrCtrl+N');
    expect(item(template, 'File', 'Quick Connect...').accelerator).toBe('CmdOrCtrl+Shift+K');
    (item(template, 'File', 'New chat').click as () => void)();
    (item(template, 'File', 'Quick Connect...').click as () => void)();
    expect(send.mock.calls).toEqual([['new-chat'], ['quick-connect']]);
  });

  it('shows and hides the panes, naming the one the window will do', () => {
    expect(item(build({ chatsShown: true, vaultsShown: false }).template, 'View', 'Hide chats').accelerator).toBe('CmdOrCtrl+Shift+B');
    expect(item(build({ chatsShown: false, vaultsShown: true }).template, 'View', 'Show chats').accelerator).toBe('CmdOrCtrl+Shift+B');
    expect(item(build({ vaultsShown: true }).template, 'View', 'Hide vaults').accelerator).toBe('CmdOrCtrl+B');
    expect(item(build({ vaultsShown: false }).template, 'View', 'Show vaults').accelerator).toBe('CmdOrCtrl+B');
  });

  it('reaches Needs you with its count, Scheduled Chats and Knowledge from View', () => {
    expect(item(build({ needsYou: 0 }).template, 'View', 'Needs you').accelerator).toBe('CmdOrCtrl+Shift+U');
    const { template, send } = build({ needsYou: 3 });
    (item(template, 'View', 'Needs you (3)').click as () => void)();
    (item(template, 'View', 'Scheduled chats').click as () => void)();
    (item(template, 'View', 'Knowledge').click as () => void)();
    expect(send.mock.calls).toEqual([['needs-you'], ['scheduled-chats'], ['knowledge']]);
  });

  it('moves between chats from the Window menu', () => {
    const { template, send } = build();
    expect(item(template, 'Window', 'Next chat').accelerator).toBe('CmdOrCtrl+Alt+Down');
    expect(item(template, 'Window', 'Previous chat').accelerator).toBe('CmdOrCtrl+Alt+Up');
    (item(template, 'Window', 'Next chat').click as () => void)();
    (item(template, 'Window', 'Previous chat').click as () => void)();
    expect(send.mock.calls).toEqual([['next-chat'], ['previous-chat']]);
  });

  it('has a Window menu with the chat and tab moves on Windows and Linux too', () => {
    const labels = submenu(build({}, false).template, 'Window').map((i) => i.label ?? i.type);
    expect(labels).toEqual(['Next chat', 'Previous chat', 'separator', 'Next tab', 'Previous tab']);
  });
});

describe('items with nothing to act on', () => {
  it('disables Lock All Vaults with none open and enables it with one', () => {
    expect(item(build({ openVaults: 0 }).template, 'File', 'Lock all vaults').enabled).toBe(false);
    expect(item(build({ openVaults: 1 }).template, 'File', 'Lock all vaults').enabled).toBe(true);
  });

  it('disables what needs an unlocked vault until one is unlocked', () => {
    const none = build({ openVaults: 1, usableVaults: 0 }).template;
    for (const label of ['New entry', 'New folder', 'Export', 'Import']) expect(item(none, 'File', label).enabled).toBe(false);
    const some = build({ openVaults: 1, usableVaults: 1 }).template;
    for (const label of ['New entry', 'New folder', 'Export', 'Import']) expect(item(some, 'File', label).enabled).toBe(true);
  });

  it('disables Sign Out when nobody is signed in', () => {
    expect(item(build({ signedIn: false }).template, 'File', 'Sign out').enabled).toBe(false);
    expect(item(build({ signedIn: true }).template, 'File', 'Sign out').enabled).toBe(true);
  });

  it('disables Close my sessions with none of the user\'s own and counts them', () => {
    expect(item(build({ mySessions: 0 }).template, 'Tools', 'Close my sessions').enabled).toBe(false);
    const open = item(build({ mySessions: 2 }).template, 'Tools', 'Close my sessions (2)');
    expect(open.enabled).toBe(true);
  });

  it('opens Agent activity from the Tools menu, with its own key', () => {
    const { template, send } = build();
    const activity = item(template, 'Tools', 'Agent activity');
    expect(activity.accelerator).toBe('CmdOrCtrl+Shift+A');
    (activity.click as () => void)();
    expect(send).toHaveBeenCalledWith('agent-activity');
  });

  it('keeps New Chat, New Vault and Open Vault available with nothing open', () => {
    const t = build({}).template;
    for (const label of ['New chat', 'New vault', 'Open vault...', 'Quick Connect...']) expect(item(t, 'File', label).enabled).not.toBe(false);
  });
});

describe('close', () => {
  it('Close Tab owns Cmd+W and Close Window moves to Cmd+Shift+W', () => {
    const { template, send } = build();
    expect(item(template, 'File', 'Close tab').accelerator).toBe('CmdOrCtrl+W');
    (item(template, 'File', 'Close tab').click as () => void)();
    expect(send).toHaveBeenCalledWith('close-tab');
    expect(item(template, 'File', 'Close window').accelerator).toBe('CmdOrCtrl+Shift+W');
    expect(item(template, 'File', 'Close window').role).toBe('close');
  });
});

describe('keys', () => {
  it('registers no key twice', () => {
    for (const mac of [true, false]) {
      const keys = acceleratorsOf(build({}, mac).template);
      expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    }
  });

  it('registers every key the table names', () => {
    const keys = acceleratorsOf(build({}, true).template);
    for (const key of Object.values(KEYS)) expect(keys).toContain(key);
  });

  it('leaves Cmd+K free', () => {
    expect(acceleratorsOf(build({}, true).template)).not.toContain('CmdOrCtrl+K');
  });

  it('opens Help and the shortcuts list', () => {
    const { template, send, openHelp } = build();
    (item(template, 'Help', 'Conduit help').click as () => void)();
    (item(template, 'Help', 'Keyboard shortcuts').click as () => void)();
    expect(openHelp).toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith('keyboard-shortcuts');
  });

  it('puts the dev items at the end of View, after the panes', () => {
    const dev: Item[] = [{ type: 'separator' }, { label: 'Zoom in' }];
    const labels = submenu(build({}, true, dev).template, 'View').map((i) => i.label ?? i.type);
    expect(labels.slice(-2)).toEqual(['separator', 'Zoom in']);
    expect(labels).toContain('Hide chats');
  });
});
