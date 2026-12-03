import './app-identity.js';
import { app, BaseWindow, BrowserWindow, globalShortcut, KeyboardEvent as ElectronKeyboardEvent, Menu, MenuItem, Tray, nativeImage, nativeTheme, ipcMain, shell, screen } from 'electron';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import fixPath from 'fix-path';
import { registerIpcHandlers } from './ipc/index.js';
import { startTeamTrust } from './ipc/team-trust-ipc.js';
import { setupAutoUpdater, stopPeriodicUpdateChecks, downloadedVersion } from './ipc/updater.js';
import { OverlayManager } from './services/overlay/overlay-manager.js';
import { logger } from './services/logger.js';
import { AppState } from './services/state.js';
import { surfaceMainWindow } from './services/main-window.js';
import { getAgentHelperPath, writeAgentInstructions } from './services/agent-instructions.js';
import {
  disableLocalNetworkWarnings,
  ensureLocalNetworkAccess,
  localNetworkAppName,
  localNetworkWarningsEnabled,
} from './services/local-network.js';
import { readAll, writeAll } from './ipc/ui-state.js';
import { readSettings } from './ipc/settings.js';
import { windowBackground } from './services/appearance-palette.js';
import { lockWhenAwayFromMain } from './ipc/vault.js';
import { lockAndHideOnClose } from './ipc/window-close-lock.js';
import { runFromTray } from './ipc/tray.js';
import { startAppScheduler, stopAppScheduler } from './services/scheduled/app-scheduler.js';
import { startVaultIdleLock } from './ipc/vault-idle.js';
import { startTrustEnding } from './ipc/vault-trust.js';
import { appQuitFlush } from './services/vault/app-quit-flush.js';
import { devServerUrl } from './services/env-config.js';
import { installExternalLinkGuard } from './services/external-link-guard.js';
import { describeDeepLink } from './services/deep-link-log.js';
import { attachStartupWindow, initStartupVault, noteLaunchUrl, noteSecondInstance } from './ipc/startup-vault.js';
import { sweepUnprotectedSecrets } from './ipc/key-store.js';
import { installZoomKeys, registerAppZoomKeyHandler, stepAppZoom } from './ipc/zoom-keys.js';
import { SKIP_SWITCH } from './services/vault/startup-modifiers.js';
import { reportFullScreen, titleBarOptions } from './window-title-bar.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isDev = !app.isPackaged;

function isAppUrl(url: string): boolean {
  try {
    if (isDev) return new URL(url).origin === new URL(devServerUrl()).origin;
    return fileURLToPath(url).startsWith(path.join(__dirname, '../dist'));
  } catch {
    return false;
  }
}

// Fix process.env.PATH for packaged apps on macOS/Linux.
// Packaged Electron apps launched from Finder inherit a minimal PATH that
// doesn't include user-installed CLI locations (/opt/homebrew/bin, ~/.local/bin, etc.).
// This must run before any engine availability checks (e.g. `claude --version`).
fixPath();

// Backfill process.env.SHELL with the user's login shell when it is missing.
// When launched from Finder/Dock on macOS, $SHELL is frequently unset, which
// makes local-shell sessions fall back to bash instead of the user's real
// login shell (e.g. /bin/zsh). os.userInfo().shell reads the passwd database
// and returns the login shell even when $SHELL is unset. On Windows
// os.userInfo().shell is null, so the non-empty-string guard skips it. We never
// override an already-set SHELL.
if (!process.env.SHELL) {
  try {
    const loginShell = os.userInfo().shell;
    if (typeof loginShell === 'string' && loginShell.length > 0) {
      process.env.SHELL = loginShell;
    }
  } catch {
    // os.userInfo() can throw on systems with no passwd entry; ignore.
  }
}

// Suppress Chromium's verbose native logging (e.g. ssl_client_socket_impl.cc
// errors that fire for every sub-resource on sites with untrusted certs).
// Level 3 = FATAL only.  Our own console.log/warn output is unaffected.
app.commandLine.appendSwitch('log-level', '3');

// Prevent uncaught errors from crashing the app
process.on('uncaughtException', (err) => {
  console.error('[main] Uncaught exception:', err.message);
});

process.on('unhandledRejection', (reason) => {
  console.error('[main] Unhandled rejection:', reason);
});

const isMac = process.platform === 'darwin';

// Set AppUserModelId to match electron-builder appId so Windows correctly
// associates taskbar icons, shortcuts, and notifications with this app.
// Must be called before app.whenReady() for consistent behavior.
app.setAppUserModelId('com.conduit.app');

// ── Deep link protocol registration ──────────────────────────────────
// Register 'conduit://' as a custom protocol for auth callbacks
const devProtocolArgs = isDev && process.argv.length >= 2 ? [path.resolve(process.argv[1])] : null;

function claimConduitProtocol(): void {
  if (devProtocolArgs) {
    if (!app.isDefaultProtocolClient('conduit', process.execPath, devProtocolArgs)) {
      app.setAsDefaultProtocolClient('conduit', process.execPath, devProtocolArgs);
    }
  } else if (!app.isDefaultProtocolClient('conduit')) {
    app.setAsDefaultProtocolClient('conduit');
  }
}
claimConduitProtocol();

// Queue deep link URLs that arrive before the app is fully ready
let pendingDeepLinkUrl: string | null = null;
let pendingFilePath: string | null = null;
let appReady = false;

/** Handle incoming deep link URL (conduit://auth/callback#user_id=...&session=...) */
function handleDeepLink(url: string) {
  console.log('[main] Deep link received:', describeDeepLink(url));

  if (!appReady) {
    console.log('[main] App not ready yet, queuing deep link');
    pendingDeepLinkUrl = url;
    noteLaunchUrl();
    return;
  }

  processDeepLink(url);
}

function processDeepLink(url: string) {
  const hashIndex = url.indexOf('#');
  if (hashIndex === -1) {
    console.warn('[main] Deep link has no hash fragment');
    return;
  }

  const params = new URLSearchParams(url.substring(hashIndex + 1));
  const userId = params.get('user_id');
  const session = params.get('session');

  console.log('[main] Parsed deep link — has user_id:', !!userId, 'has session:', !!session);

  if (userId && session) {
    const state = AppState.getInstance();
    state.authService.handleDeepLinkSession(userId, session).catch((err) => {
      console.error('[main] Failed to handle the session handoff:', err);
    });
  }

  // Bring the main window to the user's attention.
  // On macOS, win.focus() pulls the user across Spaces if the window lives
  // on a different Space — bounce the dock instead so the user notices but
  // their current Space is preserved. The window is also setVisibleOnAllWorkspaces
  // so the next user-initiated action surfaces it on the current Space.
  const win = currentMainWindow();
  if (win) {
    if (win.isMinimized()) win.restore();
    if (isMac) {
      app.dock?.bounce('informational');
    } else {
      win.focus();
    }
  }
}

// Single instance lock — needed for Windows/Linux deep links
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  // Dev and installed builds both register conduit://, so the build in use
  // reclaims it on focus; the last one launched would otherwise keep it.
  // Not on Linux: the check shells out to xdg-settings and would block on every focus.
  if (process.platform !== 'linux') {
    app.on('browser-window-focus', claimConduitProtocol);
  }
  if (devProtocolArgs) {
    // Best effort: a hard Ctrl-C can kill Electron first; focus reclaim covers that.
    app.on('before-quit', () => {
      app.removeAsDefaultProtocolClient('conduit', process.execPath, devProtocolArgs);
    });
  }

  app.on('second-instance', (_event, commandLine) => {
    // On Windows/Linux, the deep link URL is passed as a command line argument
    const url = commandLine.find(arg => arg.startsWith('conduit://'));
    if (url) handleDeepLink(url);

    // File association: check for .conduit file in command line args
    const fileArg = commandLine.find(arg => arg.endsWith('.conduit'));
    if (fileArg) handleFileOpen(fileArg);
    noteSecondInstance(commandLine);

    showMainWindow();
  });
}

// macOS: handle deep links via open-url event
app.on('open-url', (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});

// ── File association handling (.conduit vault files) ─────────────────
/** Handle a .conduit file opened via Finder/Explorer */
function handleFileOpen(filePath: string) {
  if (!filePath.endsWith('.conduit')) return;
  console.log('[main] File open received:', filePath);

  if (!appReady) {
    pendingFilePath = filePath;
    return;
  }

  processFileOpen(filePath);
}

function processFileOpen(filePath: string) {
  const win = currentMainWindow();
  if (win) {
    if (win.isMinimized()) win.restore();
    if (isMac) {
      app.dock?.bounce('informational');
    } else {
      win.focus();
    }
    win.webContents.send('open-vault-file', filePath);
  }
}

// macOS: handle file associations via open-file event
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  handleFileOpen(filePath);
});

// Keep a reference to prevent GC
import { isQuitting, setIsQuitting } from './services/app-lifecycle.js';
let tray: Tray | null = null;
let pickerWindow: BrowserWindow | null = null;
let pickerOverlay: OverlayManager | null = null;
let overlayManager: OverlayManager | null = null;
let stopIdleLock: (() => void) | null = null;
let stopTrustEnding: (() => void) | null = null;

function currentMainWindow(): BrowserWindow | null {
  return AppState.getInstance().getMainWindow();
}

/** Brings the main window forward, or opens a new one and makes it the main window everywhere. */
function showMainWindow(): BrowserWindow {
  const state = AppState.getInstance();
  const win = surfaceMainWindow(state.mainWindow, openMainWindow);
  // macOS does not always report 'show' for a window shown while the app is in the background.
  state.webManager.showParkedViews(win);
  return win;
}

function getTrayIcon(): Electron.NativeImage {
  const base = isDev
    ? path.join(__dirname, '../resources/icons/tray')
    : path.join(process.resourcesPath, 'icons/tray');

  if (isMac) {
    // Template images: macOS uses only the alpha channel and auto-handles dark/light.
    // Electron auto-detects trayTemplate@2x.png for Retina displays.
    const icon = nativeImage.createFromPath(path.join(base, 'trayTemplate.png'));
    icon.setTemplateImage(true);
    return icon;
  }

  // Windows/Linux: pick icon variant based on current system theme
  const file = nativeTheme.shouldUseDarkColors ? 'tray-dark.png' : 'tray-light.png';
  return nativeImage.createFromPath(path.join(base, file));
}

function createPickerWindow() {
  if (pickerWindow && !pickerWindow.isDestroyed()) {
    pickerWindow.focus();
    return;
  }

  // Position near tray icon
  let x: number | undefined;
  let y: number | undefined;
  const pickerWidth = 380;
  const pickerHeight = 500;

  if (tray) {
    const trayBounds = tray.getBounds();
    if (trayBounds.width > 0 && trayBounds.height > 0) {
      const display = screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y });
      x = Math.round(trayBounds.x + trayBounds.width / 2 - pickerWidth / 2);
      if (isMac) {
        // macOS: below menu bar
        y = trayBounds.y + trayBounds.height + 4;
      } else {
        // Windows: above taskbar
        y = trayBounds.y - pickerHeight - 4;
      }
      // Clamp to screen bounds
      x = Math.max(display.workArea.x, Math.min(x, display.workArea.x + display.workArea.width - pickerWidth));
      y = Math.max(display.workArea.y, Math.min(y, display.workArea.y + display.workArea.height - pickerHeight));
    }
  }

  pickerWindow = new BrowserWindow({
    width: pickerWidth,
    height: pickerHeight,
    ...(x != null && y != null ? { x, y } : { center: true }),
    frame: false,
    transparent: true,
    // Electron 43+ rounds frameless windows on Linux by default; these draw their own shape.
    ...(process.platform === 'linux' ? { roundedCorners: false } : {}),
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  // macOS: appear on the user's current Space rather than being pinned
  // to whichever Space it was created on. The picker is launched from a
  // global shortcut, so it must always show wherever the user is.
  // skipTransformProcessType: true is critical — the default transform
  // briefly flips the app between Foreground/Accessory activation policies,
  // which can strand the app as accessory (no dock icon, no menu bar
  // ownership) on macOS Sequoia. We're already a foreground app and the
  // panel doesn't need to change that.
  if (isMac) {
    pickerWindow.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
  }

  if (isDev) {
    pickerWindow.loadURL(devServerUrl('picker.html'));
  } else {
    pickerWindow.loadFile(path.join(__dirname, '../dist/picker.html'));
  }

  pickerWindow.once('ready-to-show', () => {
    pickerWindow?.show();
  });

  // The picker's toasts draw in an overlay of their own, over the picker.
  pickerOverlay = new OverlayManager(pickerWindow, { placement: 'cover' });

  pickerWindow.on('blur', () => {
    // Close on click outside
    if (pickerWindow && !pickerWindow.isDestroyed()) {
      pickerWindow.close();
    }
  });

  pickerWindow.on('closed', () => {
    pickerWindow = null;
    pickerOverlay?.destroy();
    pickerOverlay = null;
  });
}

function createTray() {
  tray = new Tray(getTrayIcon());
  tray.setToolTip('Conduit');

  if (isMac) {
    // macOS: context menu on click is the standard tray behavior; it shows what runs now.
    runFromTray({ tray, showMainWindow, picker: createPickerWindow });
  } else {
    const contextMenu = Menu.buildFromTemplate([
      { label: 'Show Conduit', click: () => showMainWindow() },
      { label: 'Credential Picker', accelerator: 'CmdOrCtrl+Shift+Space', click: () => createPickerWindow() },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]);
    // Windows/Linux: left-click shows the window, right-click shows context menu.
    // Using setContextMenu on Windows makes left-click open the menu instead of
    // showing the window, so we handle right-click manually.
    tray.on('right-click', () => {
      tray?.popUpContextMenu(contextMenu);
    });
  }

  tray.on('click', () => {
    if (isMac) app.dock?.show().catch(() => {});
    showMainWindow();
  });

  // Windows/Linux: swap tray icon when system theme changes
  if (!isMac) {
    nativeTheme.on('updated', () => {
      if (tray) tray.setImage(getTrayIcon());
    });
  }
}

function sendMenuAction(action: string) {
  currentMainWindow()?.webContents.send('menu-action', action);
}

// The current dev items, unchanged, after Home and a separator.
function devViewMenuItems(): Electron.MenuItemConstructorOptions[] {
  return [
    { type: 'separator' },
    { role: 'reload' },
    { role: 'forceReload' },
    { role: 'toggleDevTools' },
    { type: 'separator' },
    {
      label: 'Actual Size',
      accelerator: 'CmdOrCtrl+0',
      click: (_mi: MenuItem, win: BaseWindow | undefined, _ev: ElectronKeyboardEvent) => {
        const bw = win as BrowserWindow | undefined;
        if (bw) stepAppZoom(bw.webContents, 'reset');
      },
    },
    {
      label: 'Zoom In',
      accelerator: 'CmdOrCtrl+Plus',
      click: (_mi: MenuItem, win: BaseWindow | undefined, _ev: ElectronKeyboardEvent) => {
        const bw = win as BrowserWindow | undefined;
        if (bw) stepAppZoom(bw.webContents, 'in');
      },
    },
    {
      label: 'Zoom Out',
      accelerator: 'CmdOrCtrl+-',
      click: (_mi: MenuItem, win: BaseWindow | undefined, _ev: ElectronKeyboardEvent) => {
        const bw = win as BrowserWindow | undefined;
        if (bw) stepAppZoom(bw.webContents, 'out');
      },
    },
    { type: 'separator' },
    { role: 'togglefullscreen' },
    { type: 'separator' },
    {
      label: 'Trigger Test Toast',
      click: () => sendMenuAction('dev:test-toast'),
    },
  ];
}

function buildAppMenu() {
  const template: Electron.MenuItemConstructorOptions[] = [
    // macOS app menu
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              {
                label: 'Settings',
                accelerator: 'CmdOrCtrl+,',
                click: () => sendMenuAction('settings'),
              },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          } as Electron.MenuItemConstructorOptions,
        ]
      : []),
    // File menu
    {
      label: 'File',
      submenu: [
        {
          label: 'New Vault',
          click: () => sendMenuAction('new-vault'),
        },
        {
          label: 'Open Vault...',
          accelerator: 'CmdOrCtrl+O',
          click: () => sendMenuAction('open-vault'),
        },
        { type: 'separator' },
        {
          label: 'New Entry',
          accelerator: 'CmdOrCtrl+E',
          click: () => sendMenuAction('new-entry'),
        },
        {
          label: 'New Folder',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => sendMenuAction('new-folder'),
        },
        { type: 'separator' },
        {
          label: 'Export',
          click: () => sendMenuAction('export-vault'),
        },
        {
          label: 'Import',
          submenu: [
            {
              label: 'From Conduit Export...',
              click: () => sendMenuAction('import-export'),
            },
            { type: 'separator' },
            {
              label: 'From Remote Desktop Manager...',
              click: () => sendMenuAction('import-rdm'),
            },
          ],
        },
        { type: 'separator' },
        {
          label: 'Vault Management',
          submenu: [
            {
              label: 'Save Vault',
              accelerator: 'CmdOrCtrl+S',
              click: () => sendMenuAction('save-vault'),
            },
            { type: 'separator' },
            {
              label: 'Switch Vault...',
              click: () => sendMenuAction('switch-vault'),
            },
            {
              label: 'Lock Vault',
              accelerator: 'CmdOrCtrl+Shift+L',
              click: () => sendMenuAction('lock-vault'),
            },
            {
              label: 'Rename Vault...',
              click: () => sendMenuAction('rename-vault'),
            },
            { type: 'separator' },
            {
              label: 'Change Password...',
              click: () => sendMenuAction('change-vault-password'),
            },
          ],
        },
        { type: 'separator' },
        {
          label: 'Sign Out',
          click: () => sendMenuAction('sign-out'),
        },
        { type: 'separator' },
        {
          label: 'Settings',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendMenuAction('settings'),
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    // Edit menu — required on macOS for Cmd+C/V/X/A to reach the renderer
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    // View menu: Home in every build, the dev tools only in dev builds
    {
      label: 'View',
      submenu: [
        {
          label: 'Home',
          accelerator: 'CmdOrCtrl+Shift+H',
          click: () => sendMenuAction('home'),
        },
        ...(isDev ? devViewMenuItems() : []),
      ],
    },
    // Tools menu
    {
      label: 'Tools',
      submenu: [
        {
          label: 'Password Generator',
          accelerator: 'CmdOrCtrl+G',
          click: () => sendMenuAction('password-generator'),
        },
        {
          label: 'SSH Key Generator',
          click: () => sendMenuAction('ssh-key-generator'),
        },
        { type: 'separator' },
        {
          label: 'Close All Sessions',
          click: async () => {
            // Force-close all sessions on the main process (terminals, web, RDP, VNC)
            await AppState.getInstance().closeAllSessions();
            // Notify renderer to clear UI state
            sendMenuAction('close-all-sessions');
          },
        },
      ],
    },
    // Window menu (macOS only — on Windows these actions are on the title bar)
    ...(isMac
      ? [
          {
            label: 'Window',
            submenu: [
              { role: 'minimize' as const },
              { role: 'zoom' as const },
              { type: 'separator' as const },
              { role: 'front' as const },
            ],
          },
        ]
      : []),
    // Help menu
    {
      label: 'Help',
      submenu: [
        {
          label: 'Conduit Help',
          accelerator: 'F1',
          click: () => {
            const docsUrl = isDev
              ? 'https://preview.conduitdesktop.com/docs'
              : 'https://conduitdesktop.com/docs';
            shell.openExternal(docsUrl);
          },
        },
        {
          label: 'Getting Started',
          click: () => sendMenuAction('replay-onboarding'),
        },
        {
          label: "What's New",
          click: () => sendMenuAction('whats-new'),
        },
        { type: 'separator' },
        {
          label: 'Submit a Bug...',
          click: () => sendMenuAction('submit-bug'),
        },
        {
          label: 'Submit Feedback...',
          click: () => sendMenuAction('submit-feedback'),
        },
        { type: 'separator' },
        {
          label: downloadedVersion
            ? `Restart to Update to v${downloadedVersion}`
            : 'Check for Updates...',
          click: () => {
            if (downloadedVersion) {
              // Update already downloaded — restart to install
              const win = currentMainWindow();
              if (win) {
                win.webContents.send('menu-action', 'install-update');
              }
            } else {
              sendMenuAction('check-for-updates');
            }
          },
        },
        { type: 'separator' },
        {
          label: 'About Conduit',
          click: () => sendMenuAction('about'),
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function createWindow(): BrowserWindow {
  // Restore saved window bounds from ui-state
  const uiState = readAll();
  const saved = uiState['window-bounds'] as { x?: number; y?: number; width?: number; height?: number; isMaximized?: boolean } | undefined;

  let windowOpts: { x?: number; y?: number; width: number; height: number; center?: boolean } = {
    width: 1280,
    height: 800,
    center: true,
  };

  if (saved) {
    const w = saved.width && saved.width >= 1024 ? saved.width : 1280;
    const h = saved.height && saved.height >= 700 ? saved.height : 800;

    // Validate position is on a visible display
    if (saved.x != null && saved.y != null) {
      const visible = screen.getDisplayMatching({ x: saved.x, y: saved.y, width: w, height: h });
      if (visible) {
        windowOpts = { x: saved.x, y: saved.y, width: w, height: h };
      } else {
        windowOpts = { width: w, height: h, center: true };
      }
    } else {
      windowOpts = { width: w, height: h, center: true };
    }
  }

  const mainWindow = new BrowserWindow({
    ...windowOpts,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: windowBackground(readSettings(), nativeTheme.shouldUseDarkColors),
    title: 'Conduit',
    ...titleBarOptions(process.platform),
    ...(!isMac && {
      icon: path.join(
        isDev ? path.join(__dirname, '..') : process.resourcesPath,
        isDev ? 'build/icons/icon.ico' : 'icons/icon.ico'
      ),
    }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    // Apply persisted UI scale
    const settings = readSettings();
    if (settings.ui_scale && settings.ui_scale !== 1.0) {
      mainWindow.webContents.setZoomFactor(settings.ui_scale);
    }
    if (saved?.isMaximized) mainWindow.maximize();
    mainWindow.show();
  });

  // macOS: keep the dock icon and Foreground activation policy in sync
  // every time the main window surfaces. Panel-style child windows (picker,
  // overlay) and tray-driven hide/show flows can occasionally leave the
  // process in NSApplicationActivationPolicyAccessory, where the window
  // shows but the app has no dock icon and never owns the menu bar.
  // app.dock.show() restores both.
  if (isMac) {
    mainWindow.on('show', () => {
      app.dock?.show().catch(() => {
        // dock.show() rejects if already visible — safe to ignore.
      });
    });
  }

  // Hide to tray/dock on close instead of quitting.
  // Actual quit happens via app.quit() (Cmd+Q, tray "Quit", etc.).
  mainWindow.on('close', (event) => {
    // Always save window bounds
    const isMaximized = mainWindow.isMaximized();
    const bounds = mainWindow.getNormalBounds();
    const all = readAll();
    all['window-bounds'] = { ...bounds, isMaximized };
    writeAll(all);

    if (!isQuitting()) {
      event.preventDefault();
      const webManager = AppState.getInstance().webManager;
      const hidingWebViews = {
        isDestroyed: () => mainWindow.isDestroyed(),
        webContents: mainWindow.webContents,
        hide: () => {
          webManager.parkViewsOnScreen(mainWindow);
          mainWindow.hide();
        },
      };
      void lockAndHideOnClose(hidingWebViews, { lockWhenAway: lockWhenAwayFromMain });
    }
  });

  attachStartupWindow(mainWindow);
  reportFullScreen(mainWindow);
  installZoomKeys(mainWindow);
  installExternalLinkGuard(mainWindow.webContents, {
    isOwnUrl: isAppUrl,
    openExternal: (url) => shell.openExternal(url),
  });

  if (isDev) {
    mainWindow.loadURL(devServerUrl());
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  return mainWindow;
}

/** The main window plus what hangs off it. Only showMainWindow calls this, so the reference follows. */
function openMainWindow(): BrowserWindow {
  const mainWindow = createWindow();

  // Toasts float in their own transparent window above native WebContentsViews and WebView2 popups.
  overlayManager?.destroy();
  overlayManager = new OverlayManager(mainWindow);

  // Web views wait in the hidden session host while the window is hidden or gone.
  AppState.getInstance().webManager.watchMainWindow(mainWindow);

  // Forward window resize events to renderer so web views can re-sync bounds
  mainWindow.on('resize', () => {
    mainWindow.webContents.send('window-resized');
  });

  // Hide orphaned web session views when the renderer reloads (HMR, manual reload, crash recovery).
  // Native WebContentsViews survive renderer reloads but React state resets, leaving them orphaned.
  let rendererLoaded = false;
  mainWindow.webContents.on('did-finish-load', () => {
    if (rendererLoaded) {
      console.log('[main] Renderer reloaded — hiding orphaned web session views');
      const state = AppState.getInstance();
      state.webManager.hideAll();
      // Clear stale toasts from overlay window
      if (overlayManager) {
        overlayManager.pushState({ toasts: [], update: null });
      }
    }
    rendererLoaded = true;
  });

  return mainWindow;
}

app.whenReady().then(async () => {
  // Initialize production logging
  const logFile = await logger.init();
  if (logFile) {
    console.log(`[main] Logging to: ${logFile}`);
  }

  initStartupVault({ switchSet: app.commandLine.hasSwitch(SKIP_SWITCH) });
  sweepUnprotectedSecrets();
  if (process.argv.some((arg) => arg.startsWith('conduit://'))) noteLaunchUrl();

  // Personal-vault sync needs app 'ready' (powerMonitor, window focus) and must exist before IPC.
  try {
    AppState.getInstance().appSync.start();
  } catch (err) {
    console.error('[main] Personal vault sync failed to start:', err);
  }

  registerIpcHandlers();
  buildAppMenu();
  app.on('before-quit', startTeamTrust(AppState.getInstance()));
  startAppScheduler();

  // Fire anonymous telemetry — no-op if POSTHOG_API_KEY isn't set or if
  // the user has opted out in Settings.
  const { track } = await import('./services/analytics.js');
  track('app.launched');

  // Write agent instruction files for external tools (non-blocking, best-effort)
  writeAgentInstructions().catch((err) => {
    console.warn('[main] Failed to write agent instruction files:', err);
  });

  // Heal anything pointing at a predecessor Conduit MCP from prior installs:
  //   1. Rewrite stale ~/.claude.json entries.
  //   2. Refresh the in-app agent .mcp.json files (existing sessions reuse
  //      their working dir, so this must happen at startup — not just on
  //      session creation).
  //   3. SIGTERM any leftover OLD MCP processes; the CLI host will respawn
  //      from the now-current config on its next tool call.
  // Best-effort throughout; never blocks startup.
  try {
    const {
      migrateStaleConduitMcpEntries,
      refreshAgentMcpConfigs,
      reapStaleConduitMcpProcesses,
    } = await import('./services/mcp-migration.js');
    const currentMcpScript = app.isPackaged
      ? path.join(process.resourcesPath, 'mcp', 'dist', 'index.js')
      : path.resolve(app.getAppPath(), 'mcp', 'dist', 'index.js');
    migrateStaleConduitMcpEntries(getAgentHelperPath());
    refreshAgentMcpConfigs(getAgentHelperPath());
    reapStaleConduitMcpProcesses(currentMcpScript);
  } catch (err) {
    console.warn('[main] MCP migration failed:', err);
  }

  // Kick off FreeRDP build in background (dev only — packaged apps bundle the binary)
  if (isDev) {
    import('./services/rdp/engines/build-helper.js').then(({ startupFreeRdpCheck, watchFreeRdpSources }) => {
      startupFreeRdpCheck();
      const stopWatching = watchFreeRdpSources();
      app.on('before-quit', stopWatching);
    }).catch((err) => {
      console.warn('[main] Failed to start FreeRDP background build:', err);
    });
  }

  // Set native theme from persisted settings
  ipcMain.on('set-native-theme', (_event, theme: string) => {
    if (theme === 'dark' || theme === 'light' || theme === 'system') {
      nativeTheme.themeSource = theme;
    }
  });

  // The window background follows the scheme when the OS or the chosen theme flips the mode (spec 7.2).
  nativeTheme.on('updated', () => {
    currentMainWindow()?.setBackgroundColor(windowBackground(readSettings(), nativeTheme.shouldUseDarkColors));
  });

  // Live UI scale adjustment from settings
  ipcMain.on('set-zoom-factor', (_event, factor: number) => {
    const win = currentMainWindow();
    if (win && factor >= 0.75 && factor <= 1.5) {
      win.webContents.setZoomFactor(factor);
      win.webContents.send('zoom-factor-changed', factor);
    }
  });

  registerAppZoomKeyHandler(isDev);

  ipcMain.handle('get-zoom-factor', () => {
    return currentMainWindow()?.webContents.getZoomFactor() ?? 1;
  });

  showMainWindow();
  createTray();
  stopIdleLock = startVaultIdleLock(currentMainWindow);
  stopTrustEnding = startTrustEnding(AppState.getInstance());

  // ── Credential Picker IPC + global shortcut ─────────────────────
  ipcMain.handle('picker_close', () => {
    if (pickerWindow && !pickerWindow.isDestroyed()) {
      pickerWindow.close();
    }
  });

  ipcMain.handle('picker_show_main', () => {
    if (pickerWindow && !pickerWindow.isDestroyed()) {
      pickerWindow.close();
    }
    showMainWindow();
  });

  try {
    globalShortcut.register('CommandOrControl+Shift+Space', () => {
      createPickerWindow();
    });
  } catch (err) {
    console.warn('[main] Failed to register global shortcut for picker:', err);
  }

  // Pull-model IPC: renderer asks for pending vault file on mount
  ipcMain.handle('get_pending_vault_file', () => {
    const fp = pendingFilePath;
    pendingFilePath = null;
    return fp;
  });

  // Windows/Linux first launch: file path comes via process.argv
  if (!isMac) {
    const fileArg = process.argv.find(arg => arg.endsWith('.conduit'));
    if (fileArg) {
      console.log('[main] Found .conduit file in argv:', fileArg);
      pendingFilePath = fileArg;
    }
  }

  // ── macOS Local Network permission ───────────────────────────────
  // macOS only evaluates the permission when the app actually touches the
  // LAN, and it only ever offers the consent alert once per app identity.
  // Probing on every launch moves that decision to startup instead of the
  // middle of the user's first SSH/RDP/VNC connection. Runs in the
  // background — the settle window waits on the user answering the alert.
  if (!app.isPackaged) disableLocalNetworkWarnings();
  if (isMac) {
    ensureLocalNetworkAccess()
      .then((status) => {
        const appName = localNetworkAppName(app.isPackaged);
        console.log(`[main] macOS local network access: ${status} (${appName})`);
        if (status === 'denied' && localNetworkWarningsEnabled()) {
          currentMainWindow()?.webContents.send('local-network:blocked', { appName });
        }
      })
      .catch((err) => {
        console.warn('[main] Local network probe failed:', err);
      });
  }

  // Mark app as ready and process any queued deep links
  appReady = true;
  if (pendingDeepLinkUrl) {
    console.log('[main] Processing queued deep link');
    processDeepLink(pendingDeepLinkUrl);
    pendingDeepLinkUrl = null;
  }

  // IPC socket server for MCP is now managed by McpGatekeeper
  // (starts/stops dynamically based on user's auth state and tier)

  // Check for updates after window is ready (non-blocking)
  // electron-updater uses forceDevUpdateConfig + dev-app-update.yml in dev mode
  {
    setupAutoUpdater().catch((err) => {
      console.error('[updater] setupAutoUpdater failed:', err);
    });

    // Rebuild menu when update is downloaded (dynamic label: "Restart to Update to vX.Y.Z")
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    app.on('conduit:update-downloaded' as any, () => {
      buildAppMenu();
    });
  }

  app.on('activate', () => {
    if (isMac) app.dock?.show().catch(() => {});
    showMainWindow();
  });
});

app.on('window-all-closed', () => {
  // App stays running in tray/dock. Quit via app.quit() (Cmd+Q, tray menu).
});

app.on('before-quit', (event) => {
  setIsQuitting(true);
  // The first quit with a personal vault open waits for one bounded flush and lease release.
  if (appQuitFlush().beforeQuit(event)) return;
  stopIdleLock?.();
  stopIdleLock = null;
  stopTrustEnding?.();
  stopTrustEnding = null;
  stopPeriodicUpdateChecks();
  globalShortcut.unregisterAll();

  // Destroy tray to release the process on Windows/Linux
  if (tray) {
    tray.destroy();
    tray = null;
  }

  if (pickerWindow && !pickerWindow.isDestroyed()) {
    pickerWindow.close();
    pickerWindow = null;
  }

  if (overlayManager) {
    overlayManager.destroy();
    overlayManager = null;
  }

  // Clean up all sessions and services
  try {
    const state = AppState.getInstance();
    state.webManager.destroyAll();
    stopAppScheduler();
    state.chatRecorder.stop();
    state.chatHost.closeAll();
    state.mcpGatekeeper.shutdown();
    state.vaultLock.cleanup();
    state.networkLock.cleanup();
  } catch {
    // AppState may not be initialized if quitting early
  }

  logger.close();
});
