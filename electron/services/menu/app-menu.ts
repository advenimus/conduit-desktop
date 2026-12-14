// The application menu as one pure template: what each item does, which keys own it, and which items
// have nothing to act on. main builds it again whenever the state it reads changes.

import type { MenuItemConstructorOptions } from 'electron';

type Item = MenuItemConstructorOptions;

/** What the menu follows. Everything is a plain value so the template can be compared and tested. */
export interface AppMenuState {
  /** Vaults held open or soft-locked. */
  readonly openVaults: number;
  /** Vaults unlocked and usable now. */
  readonly usableVaults: number;
  readonly signedIn: boolean;
  /** Sessions the user opened themselves. */
  readonly mySessions: number;
  /** Questions waiting on the user. */
  readonly needsYou: number;
  readonly chatsShown: boolean;
  readonly vaultsShown: boolean;
  /** The version downloaded and waiting for a restart, if any. */
  readonly updateVersion: string | null;
}

export const INITIAL_MENU_STATE: AppMenuState = {
  openVaults: 0,
  usableVaults: 0,
  signedIn: false,
  mySessions: 0,
  needsYou: 0,
  chatsShown: true,
  vaultsShown: true,
  updateVersion: null,
};

export interface AppMenuInput {
  readonly mac: boolean;
  readonly appName: string;
  readonly state: AppMenuState;
  /** Tells the window which menu action ran. */
  readonly send: (action: string) => void;
  readonly openHelp: () => void;
  /** The View menu's dev-only items, which open with their own separator. */
  readonly devViewItems: readonly Item[];
}

/** The keys the menu registers, so the window never registers them again. */
export const KEYS = {
  newChat: 'CmdOrCtrl+N',
  newTerminal: 'CmdOrCtrl+T',
  quickConnect: 'CmdOrCtrl+Shift+K',
  openVault: 'CmdOrCtrl+O',
  newEntry: 'CmdOrCtrl+E',
  newFolder: 'CmdOrCtrl+Shift+N',
  closeTab: 'CmdOrCtrl+W',
  closeWindow: 'CmdOrCtrl+Shift+W',
  lockAll: 'CmdOrCtrl+Shift+L',
  settings: 'CmdOrCtrl+,',
  home: 'CmdOrCtrl+Shift+H',
  toggleChats: 'CmdOrCtrl+Shift+B',
  toggleVaults: 'CmdOrCtrl+B',
  needsYou: 'CmdOrCtrl+Shift+U',
  passwordGenerator: 'CmdOrCtrl+G',
  agentActivity: 'CmdOrCtrl+Shift+A',
  nextChat: 'CmdOrCtrl+Alt+Down',
  previousChat: 'CmdOrCtrl+Alt+Up',
  help: 'F1',
} as const;

const SEPARATOR: Item = { type: 'separator' };

const countLabel = (label: string, n: number): string => (n > 0 ? `${label} (${n})` : label);

function updateItem({ state, send }: AppMenuInput): Item {
  return state.updateVersion
    ? { label: `Restart to Update to v${state.updateVersion}`, click: () => send('install-update') }
    : { label: 'Check for Updates...', click: () => send('check-for-updates') };
}

function appMenu(input: AppMenuInput): Item[] {
  if (!input.mac) return [];
  const { send, appName } = input;
  return [
    {
      label: appName,
      submenu: [
        { label: 'About Conduit', click: () => send('about') },
        updateItem(input),
        SEPARATOR,
        { label: 'Settings', accelerator: KEYS.settings, click: () => send('settings') },
        SEPARATOR,
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        SEPARATOR,
        { role: 'quit' },
      ],
    },
  ];
}

function fileMenu({ mac, state, send }: AppMenuInput): Item {
  const hasUnlocked = state.usableVaults > 0;
  return {
    label: 'File',
    submenu: [
      { label: 'New Chat', accelerator: KEYS.newChat, click: () => send('new-chat') },
      { label: 'New Local Terminal', accelerator: KEYS.newTerminal, click: () => send('new-terminal') },
      { label: 'Quick Connect...', accelerator: KEYS.quickConnect, click: () => send('quick-connect') },
      SEPARATOR,
      { label: 'New Vault', click: () => send('new-vault') },
      { label: 'Open Vault...', accelerator: KEYS.openVault, click: () => send('open-vault') },
      SEPARATOR,
      { label: 'New Entry', accelerator: KEYS.newEntry, enabled: hasUnlocked, click: () => send('new-entry') },
      { label: 'New Folder', accelerator: KEYS.newFolder, enabled: hasUnlocked, click: () => send('new-folder') },
      SEPARATOR,
      { label: 'Export', enabled: hasUnlocked, click: () => send('export-vault') },
      {
        label: 'Import',
        enabled: hasUnlocked,
        submenu: [
          { label: 'From Conduit Export...', click: () => send('import-export') },
          SEPARATOR,
          { label: 'From Remote Desktop Manager...', click: () => send('import-rdm') },
        ],
      },
      SEPARATOR,
      { label: 'Close Tab', accelerator: KEYS.closeTab, click: () => send('close-tab') },
      { label: 'Close Window', accelerator: KEYS.closeWindow, role: 'close' },
      SEPARATOR,
      { label: 'Lock All Vaults', accelerator: KEYS.lockAll, enabled: state.openVaults > 0, click: () => send('lock-vault') },
      { label: 'Sign Out', enabled: state.signedIn, click: () => send('sign-out') },
      ...(mac
        ? []
        : [SEPARATOR, { label: 'Settings', accelerator: KEYS.settings, click: () => send('settings') }, SEPARATOR, { role: 'quit' } as Item]),
    ],
  };
}

const editMenu: Item = {
  label: 'Edit',
  submenu: [{ role: 'undo' }, { role: 'redo' }, SEPARATOR, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }],
};

function viewMenu({ state, send, devViewItems }: AppMenuInput): Item {
  return {
    label: 'View',
    submenu: [
      { label: 'Home', accelerator: KEYS.home, click: () => send('home') },
      SEPARATOR,
      { label: state.chatsShown ? 'Hide Chats' : 'Show Chats', accelerator: KEYS.toggleChats, click: () => send('toggle-chats') },
      { label: state.vaultsShown ? 'Hide Vaults' : 'Show Vaults', accelerator: KEYS.toggleVaults, click: () => send('toggle-vaults') },
      SEPARATOR,
      { label: countLabel('Needs You', state.needsYou), accelerator: KEYS.needsYou, click: () => send('needs-you') },
      { label: 'Scheduled Chats', click: () => send('scheduled-chats') },
      { label: 'Knowledge', click: () => send('knowledge') },
      SEPARATOR,
      { label: 'Split Right', click: () => send('split-right') },
      { label: 'Split Down', click: () => send('split-down') },
      ...devViewItems,
    ],
  };
}

function toolsMenu({ state, send }: AppMenuInput): Item {
  return {
    label: 'Tools',
    submenu: [
      { label: 'Password Generator', accelerator: KEYS.passwordGenerator, click: () => send('password-generator') },
      { label: 'SSH Key Generator', click: () => send('ssh-key-generator') },
      SEPARATOR,
      { label: 'Agent Activity', accelerator: KEYS.agentActivity, click: () => send('agent-activity') },
      SEPARATOR,
      { label: countLabel('Close My Sessions', state.mySessions), enabled: state.mySessions > 0, click: () => send('close-my-sessions') },
    ],
  };
}

function windowMenu({ mac, send }: AppMenuInput): Item {
  return {
    label: 'Window',
    submenu: [
      { label: 'Next Chat', accelerator: KEYS.nextChat, click: () => send('next-chat') },
      { label: 'Previous Chat', accelerator: KEYS.previousChat, click: () => send('previous-chat') },
      SEPARATOR,
      { label: 'Next Tab', click: () => send('next-tab') },
      { label: 'Previous Tab', click: () => send('previous-tab') },
      ...(mac ? [SEPARATOR, { role: 'minimize' } as Item, { role: 'zoom' } as Item, SEPARATOR, { role: 'front' } as Item] : []),
    ],
  };
}

function helpMenu(input: AppMenuInput): Item {
  const { mac, send, openHelp } = input;
  return {
    label: 'Help',
    submenu: [
      { label: 'Conduit Help', accelerator: KEYS.help, click: openHelp },
      { label: 'Getting Started', click: () => send('replay-onboarding') },
      { label: "What's New", click: () => send('whats-new') },
      { label: 'Keyboard Shortcuts', click: () => send('keyboard-shortcuts') },
      SEPARATOR,
      { label: 'Submit a Bug...', click: () => send('submit-bug') },
      { label: 'Submit Feedback...', click: () => send('submit-feedback') },
      ...(mac ? [] : [SEPARATOR, updateItem(input), SEPARATOR, { label: 'About Conduit', click: () => send('about') } as Item]),
    ],
  };
}

export function appMenuTemplate(input: AppMenuInput): Item[] {
  return [
    ...appMenu(input),
    fileMenu(input),
    editMenu,
    viewMenu(input),
    toolsMenu(input),
    windowMenu(input),
    helpMenu(input),
  ];
}

/** Every accelerator in the template, submenus included. */
export function acceleratorsOf(items: readonly Item[]): string[] {
  return items.flatMap((item) => [
    ...(typeof item.accelerator === 'string' ? [item.accelerator] : []),
    ...(Array.isArray(item.submenu) ? acceleratorsOf(item.submenu) : []),
  ]);
}
