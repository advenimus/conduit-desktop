// Writes the per-device launcher app. Electron runs it instead of the repo root so each device gets
// its own appData (and so its own Chromium profile, single-instance lock and Conduit data dir).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO } from './run-context.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const LAUNCHER_MAIN = `import fs from 'node:fs';
import cp from 'node:child_process';
import os from 'node:os';
import { createRequire, registerHooks, syncBuiltinESMExports } from 'node:module';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, Notification, Tray as NativeTray, app, globalShortcut, ipcMain, powerMonitor } from 'electron';
import { clockFromLaunchEnv } from './movable-clock.mjs';
import { installProviderRedirect } from './provider-redirect.mjs';
import { installRealProviderHome } from './real-provider-home.mjs';
import { installFakeTouchId } from './fake-touch-id.mjs';
import { installFixedIdle } from './fixed-idle.mjs';
import { installPrivateClipboard } from './private-clipboard.mjs';

const appData = process.env.CV_APPDATA;
const mainJs = process.env.CV_MAIN_JS;
const logFile = process.env.CV_LOG;
if (!appData || !mainJs || !logFile) throw new Error('CV_APPDATA, CV_MAIN_JS and CV_LOG are required');

const JWT = /eyJ[\\w-]{6,}\\.[\\w-]{6,}\\.[\\w-]{6,}/g;
const NAMED = /((?:refresh_token|access_token|session|session_secret|secret|password)["']?\\s*[:=]\\s*["']?)[^\\s"'&,}]{8,}/gi;
const APPWRITE_KEY = /\\b(?:standard|dynamic)_[0-9a-f]{32,}\\b/g;
const redact = (s) => s.replace(JWT, '<jwt>').replace(APPWRITE_KEY, '<key>').replace(NAMED, '$1<redacted>');

for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream);
  stream.write = (chunk, ...rest) => {
    try {
      fs.appendFileSync(logFile, redact(String(chunk)));
    } catch {
      // A full disk must not take the app down.
    }
    return write(chunk, ...rest);
  };
}

app.setPath('appData', appData);
app.commandLine.appendSwitch('use-mock-keychain');

// Isolation from the real machine: keep the user's conduit:// handler and global shortcut, and
// never reap MCP servers outside this sandbox (the startup reaper scans every process).
app.setAsDefaultProtocolClient = () => true;
app.removeAsDefaultProtocolClient = () => true;
app.isDefaultProtocolClient = () => true;
// Global shortcuts are kept here instead of registered with the OS; __cvShortcut(accelerator) runs one.
const shortcuts = new Map();
globalShortcut.register = (accelerator, callback) => {
  shortcuts.set(accelerator, callback);
  return false;
};
globalThis.__cvShortcut = (accelerator) => {
  const callback = shortcuts.get(accelerator);
  if (!callback) return false;
  callback();
  return true;
};
// A fixed computer name, so screenshots of the sync devices list never carry the real one.
if (process.env.CV_HOSTNAME) {
  const fixed = process.env.CV_HOSTNAME;
  os.hostname = () => fixed;
  const execFileSync = cp.execFileSync;
  cp.execFileSync = (file, args, options) =>
    String(file).endsWith('scutil') && Array.isArray(args) && args.includes('ComputerName') ? \`\${fixed}\\n\` : execFileSync(file, args, options);
}
// The system idle time starts at 0 instead of the real machine's, so an idle lock or an inactive
// lease never depends on whether someone is at the Mac; the harness sets it with stubSystemIdle.
globalThis.__cvIdle = installFixedIdle(powerMonitor);
const execSync = cp.execSync;
cp.execSync = (command, options) =>
  typeof command === 'string' && command.startsWith('ps -axww') ? '' : execSync(command, options);
// CV_PASTEBOARD: this device's own clipboard (private-clipboard.mjs).
installPrivateClipboard(cp);
// CV_PROVIDER_STAND_INS=<bin folder>: every start of claude or codex runs the stand-in there instead.
globalThis.__cvProviderSpawns = [];
// Code the harness runs in the main process cannot import() by itself (it is evaluated, not loaded).
globalThis.__cvImport = (specifier) => import(specifier);
// node-pty is loaded here, before the app imports it, so the app's terminal chats get the patched spawn.
const pty = process.env.CV_PROVIDER_STAND_INS ? createRequire(mainJs)('node-pty') : null;
if (installProviderRedirect(cp, process.env.CV_PROVIDER_STAND_INS, globalThis.__cvProviderSpawns, pty)) {
  process.env.PATH = \`\${process.env.CV_PROVIDER_STAND_INS}:\${process.env.PATH ?? ''}\`;
}
// CV_REAL_PROVIDER_HOME=<home> (opt-in real-providers suite only): the installed claude and codex start with that HOME.
if (process.env.CV_REAL_PROVIDER_HOME && process.env.CV_PROVIDER_STAND_INS) throw new Error('CV_REAL_PROVIDER_HOME and CV_PROVIDER_STAND_INS cannot both be set');
installRealProviderHome(cp, process.env.CV_REAL_PROVIDER_HOME, globalThis.__cvProviderSpawns);
// CV_FAKE_TOUCH_ID=success|cancelled: Touch ID answers so with no OS prompt; __cvTouchId.prompts lists each one.
globalThis.__cvTouchId = installFakeTouchId(cp, process.env.CV_FAKE_TOUCH_ID);
syncBuiltinESMExports();

// Toast recorder for the harness: the renderer pushes every toast list to the overlay window over
// this channel, and short toasts can come and go before the overlay page has loaded.
globalThis.__cvToasts = { log: [], now: [] };
ipcMain.on('overlay:push-state', (_event, state) => {
  const toasts = Array.isArray(state?.toasts) ? state.toasts : [];
  const rec = globalThis.__cvToasts;
  rec.now = toasts.map((t) => ({ id: t.id, title: t.title, actions: (t.actions ?? []).map((a) => ({ id: a.id, label: a.label })) }));
  for (const t of toasts) {
    if (rec.log.some((x) => x.id === t.id)) continue;
    rec.log.push({ id: t.id, type: t.type, title: t.title, message: t.message ?? null, actions: (t.actions ?? []).map((a) => a.label), at: Date.now() });
  }
});

// CV_HOLD_IPC=<channel>[,<channel>] holds those invoke channels until __cvReleaseIpc(channel), so a
// screen that lasts only while a call runs (an opening screen) stays up for the harness to see.
const heldChannels = new Map((process.env.CV_HOLD_IPC ?? '').split(',').filter(Boolean).map((c) => {
  let release = () => {};
  const gate = new Promise((resolve) => (release = resolve));
  return [c, { gate, release }];
}));
if (heldChannels.size > 0) {
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    const held = heldChannels.get(channel);
    return handle(channel, held ? async (...args) => { await held.gate; return listener(...args); } : listener);
  };
}
globalThis.__cvReleaseIpc = (channel) => heldChannels.get(channel)?.release();

// CV_CLOCK=<offset ms> gives the main process a wall clock the harness moves with __cvClock.advance(ms).
// Without it Date is left alone. This file is the harness's own app, never part of a packaged build.
globalThis.__cvClock = clockFromLaunchEnv(globalThis, process.env);

// The native constructor registers a status item before any recorder can intercept its methods.
// Substitute the entry point's named Tray import even when mainJs belongs to a cached release.
let Tray = NativeTray;
if (process.env.CV_NATIVE_TRAY !== '1') {
  const entry = pathToFileURL(fs.realpathSync(mainJs)).href;
  const substitute = new URL('./private-tray.mjs', import.meta.url).href;
  Tray = (await import(substitute)).Tray;
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier !== 'electron' || context.parentURL !== entry) return nextResolve(specifier, context);
      hook.deregister();
      return { url: substitute, shortCircuit: true };
    },
  });
}

// The tray the app made, its menu and tooltip, so the harness can read it and click its items.
globalThis.__cvTray = { tray: null, menu: null, toolTip: null, title: null };
for (const [method, key] of [['setContextMenu', 'menu'], ['popUpContextMenu', 'menu'], ['setToolTip', 'toolTip'], ['setTitle', 'title']]) {
  const original = Tray.prototype[method];
  Tray.prototype[method] = function recordTray(value, ...rest) {
    globalThis.__cvTray.tray = this;
    if (value !== undefined) globalThis.__cvTray[key] = value;
    return original.call(this, value, ...rest);
  };
}

// Desktop notifications the app shows, so the harness reads them and clicks their buttons. They reach
// the screen only with CV_SHOW_NOTIFICATIONS=1, so test devices do not fill Notification Center.
globalThis.__cvNotifications = [];
const showNotification = Notification.prototype.show;
const closeNotification = Notification.prototype.close;
Notification.prototype.show = function recordNotification(...rest) {
  globalThis.__cvNotifications.push({ notice: this, title: this.title, body: this.body, actions: (this.actions ?? []).map((a) => a.text), closed: false });
  if (process.env.CV_SHOW_NOTIFICATIONS === '1') return showNotification.call(this, ...rest);
};
Notification.prototype.close = function recordClose(...rest) {
  const rec = globalThis.__cvNotifications.find((r) => r.notice === this);
  if (rec) rec.closed = true;
  return closeNotification.call(this, ...rest);
};

// Popup menus and the picker close when they lose focus, and a test device is rarely the active app,
// so a device launched with CV_KEEP_POPUPS=1 keeps them open until the harness closes them.
if (process.env.CV_KEEP_POPUPS === '1') {
  app.on('browser-window-created', (_event, win) => {
    win.webContents.once('dom-ready', () => {
      const url = win.webContents.getURL();
      if (url.startsWith('data:text/html') || url.includes('/picker.html')) win.removeAllListeners('blur');
    });
  });
}

// Quiet mode (default; CV_QUIET=0 turns it off): test devices stay invisible and click-through, never
// take keyboard focus and show no Dock icon, so a run does not interrupt whoever is using the machine.
// The harness drives pages over CDP, which needs neither OS focus nor a visible window; the switches
// keep invisible windows rendering and their timers at full speed.
if (process.env.CV_QUIET !== '0') {
  for (const sw of ['disable-backgrounding-occluded-windows', 'disable-renderer-backgrounding', 'disable-background-timer-throttling']) {
    app.commandLine.appendSwitch(sw);
  }
  if (process.platform === 'darwin') {
    app.setActivationPolicy('accessory');
    if (app.dock) {
      app.dock.show = () => Promise.resolve();
      app.dock.bounce = () => -1;
    }
  }
  app.focus = () => {};
  const win = BrowserWindow.prototype;
  const setOpacity = win.setOpacity;
  const setIgnoreMouseEvents = win.setIgnoreMouseEvents;
  win.show = function show() {
    return this.showInactive();
  };
  win.focus = function focus() {};
  win.moveTop = function moveTop() {};
  win.setOpacity = function quietOpacity() {};
  win.setIgnoreMouseEvents = function quietIgnoreMouse() {};
  app.on('browser-window-created', (_event, created) => {
    setOpacity.call(created, 0);
    setIgnoreMouseEvents.call(created, true);
    created.webContents.setBackgroundThrottling(false);
  });
}

await import(pathToFileURL(mainJs).href);
`;

export function electronBinary() {
  const rel = fs.readFileSync(path.join(REPO, 'node_modules', 'electron', 'path.txt'), 'utf8').trim();
  return path.join(REPO, 'node_modules', 'electron', 'dist', rel);
}

function linkIfMissing(target, linkPath) {
  if (fs.existsSync(linkPath)) return;
  fs.symlinkSync(target, linkPath, 'dir');
}

/** Returns the launcher directory for Electron's app argument. */
export function writeLauncher(root, { version }) {
  const dir = path.join(root, 'launcher');
  fs.mkdirSync(dir, { recursive: true });
  // Same name as the repo's package.json (no productName), so app.getName() and the data dir match dev.
  const pkg = { name: 'conduit', version, private: true, type: 'module', main: 'main.mjs' };
  fs.writeFileSync(path.join(dir, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, 'main.mjs'), LAUNCHER_MAIN);
  fs.copyFileSync(path.join(HERE, 'movable-clock.mjs'), path.join(dir, 'movable-clock.mjs'));
  fs.copyFileSync(path.join(HERE, 'provider-redirect.mjs'), path.join(dir, 'provider-redirect.mjs'));
  fs.copyFileSync(path.join(HERE, 'real-provider-home.mjs'), path.join(dir, 'real-provider-home.mjs'));
  fs.copyFileSync(path.join(HERE, 'fake-touch-id.mjs'), path.join(dir, 'fake-touch-id.mjs'));
  fs.copyFileSync(path.join(HERE, 'fixed-idle.mjs'), path.join(dir, 'fixed-idle.mjs'));
  fs.copyFileSync(path.join(HERE, 'private-tray.mjs'), path.join(dir, 'private-tray.mjs'));
  fs.copyFileSync(path.join(HERE, 'private-clipboard.mjs'), path.join(dir, 'private-clipboard.mjs'));
  // app.getAppPath() is this directory; the app registers <appPath>/mcp/dist/index.js with agents.
  linkIfMissing(path.join(REPO, 'mcp'), path.join(dir, 'mcp'));
  // The RDP engine looks for its helper under <appPath>/freerdp-helper/bundle.
  if (fs.existsSync(path.join(REPO, 'freerdp-helper', 'bundle'))) linkIfMissing(path.join(REPO, 'freerdp-helper'), path.join(dir, 'freerdp-helper'));
  return dir;
}
