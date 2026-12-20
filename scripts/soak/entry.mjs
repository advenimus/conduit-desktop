// Entry point of the soak test copy only (package-test-copy.mjs sets it as the copy's "main"); a
// release never contains this file. It keeps the copy away from the real machine the way the live
// harness's launcher does, records what the app does without a window, then loads the real app.
//
// SOAK_ROOT (required): appData, metrics and control files live under it.
// SOAK_STAND_INS: folder with the provider stand-ins; every claude or codex start runs them instead.
// SOAK_SAMPLE_MS: how often the metrics file gets a line (default 60000); SOAK_METRICS_FILE: where it is.

import fs from 'node:fs';
import cp from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BrowserWindow, Notification, Tray, app, globalShortcut, powerMonitor, webContents } from 'electron';
import { installProviderRedirect } from './provider-redirect.mjs';

const root = process.env.SOAK_ROOT;
if (!root) throw new Error('SOAK_ROOT is required');
const here = path.dirname(fileURLToPath(import.meta.url));
const mainJs = path.join(here, '..', 'main.js');
const metricsFile = process.env.SOAK_METRICS_FILE || path.join(root, 'metrics.jsonl');
const sampleMs = Number(process.env.SOAK_SAMPLE_MS) || 60_000;
const note = (what, data = {}) => console.log(`[soak] ${JSON.stringify({ at: new Date().toISOString(), pid: process.pid, what, ...data })}`);

app.setPath('appData', path.join(root, 'appData'));

// The owner's conduit:// handler, global shortcuts and MCP processes stay untouched.
app.setAsDefaultProtocolClient = () => true;
app.removeAsDefaultProtocolClient = () => true;
app.isDefaultProtocolClient = () => true;
globalShortcut.register = () => false;
globalShortcut.registerAll = () => {};
const execSync = cp.execSync;
cp.execSync = (command, options) => (typeof command === 'string' && command.startsWith('ps -axww') ? '' : execSync(command, options));

// Only loopback interfaces: the startup Local Network probe then has nothing to ask about, so this
// new app identity never raises the system's consent alert on the owner's screen.
const networkInterfaces = os.networkInterfaces;
os.networkInterfaces = () => Object.fromEntries(Object.entries(networkInterfaces()).filter(([, list]) => (list ?? []).every((a) => a.internal)));

const pty = process.env.SOAK_STAND_INS ? createRequire(mainJs)('node-pty') : null;
if (installProviderRedirect(cp, process.env.SOAK_STAND_INS, [], pty)) {
  process.env.PATH = `${process.env.SOAK_STAND_INS}:${process.env.PATH ?? ''}`;
}
syncBuiltinESMExports();

// No focus stealing, no Dock bounce, no system notification prompt for this new app identity.
app.focus = () => {};
if (app.dock) app.dock.bounce = () => -1;
BrowserWindow.prototype.focus = function noFocus() {};
BrowserWindow.prototype.moveTop = function noMoveTop() {};
const showInactive = BrowserWindow.prototype.showInactive;
BrowserWindow.prototype.show = function show() {
  return showInactive.call(this);
};
Notification.prototype.show = function recordNotification() {
  note('notification', { title: this.title, body: this.body, actions: (this.actions ?? []).map((a) => a.text) });
};
for (const method of ['setTitle', 'setToolTip']) {
  const original = Tray.prototype[method];
  Tray.prototype[method] = function recordTray(value, ...rest) {
    note(`tray ${method}`, { value });
    return original.call(this, value, ...rest);
  };
}

function role(wc) {
  const url = wc.getURL();
  if (url.includes('/dist/index.html')) return 'main window';
  if (url.includes('/dist/picker.html')) return 'picker';
  if (url.startsWith('data:')) return 'overlay';
  if (url === 'about:blank' || url === '') return BrowserWindow.fromWebContents(wc) ? 'session host' : 'blank';
  if (/^https?:/.test(url)) return 'web session';
  return 'other';
}

function mainWindow() {
  return BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes('/dist/index.html')) ?? null;
}

function countFds() {
  try {
    return fs.readdirSync('/dev/fd').length;
  } catch {
    return null;
  }
}

function sample() {
  const contents = webContents.getAllWebContents().filter((wc) => !wc.isDestroyed());
  const mem = process.memoryUsage();
  const line = {
    wall: Date.now(),
    uptimeS: Math.round(process.uptime()),
    procs: app.getAppMetrics().map((m) => ({
      pid: m.pid,
      type: m.type,
      service: m.serviceName ?? null,
      cpu: Math.round(m.cpu.percentCPUUsage * 10) / 10,
      wakeups: m.cpu.idleWakeupsPerSecond,
      wsKb: m.memory.workingSetSize,
      peakKb: m.memory.peakWorkingSetSize,
    })),
    contents: contents.map((wc) => ({ id: wc.id, pid: wc.getOSProcessId(), role: role(wc), throttled: wc.getBackgroundThrottling() })),
    windows: BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).map((w) => ({ id: w.id, visible: w.isVisible(), role: role(w.webContents), views: w.contentView.children.length })),
    main: {
      fds: countFds(),
      handles: process._getActiveHandles?.().length ?? null,
      requests: process._getActiveRequests?.().length ?? null,
      rssKb: Math.round(mem.rss / 1024),
      heapUsedKb: Math.round(mem.heapUsed / 1024),
      externalKb: Math.round(mem.external / 1024),
      arrayBuffersKb: Math.round(mem.arrayBuffers / 1024),
    },
  };
  fs.appendFileSync(metricsFile, `${JSON.stringify(line)}\n`);
}

app.on('render-process-gone', (_e, wc, details) => note('render-process-gone', { role: role(wc), ...details }));
app.on('child-process-gone', (_e, details) => note('child-process-gone', details));
app.on('web-contents-created', (_e, wc) => {
  wc.on('unresponsive', () => note('unresponsive', { role: role(wc) }));
  wc.on('responsive', () => note('responsive', { role: role(wc) }));
});
app.on('browser-window-created', (_e, win) => {
  win.on('show', () => note('window show', { role: role(win.webContents) }));
  win.on('hide', () => note('window hide', { role: role(win.webContents) }));
});

// The soak driver's "user closes the window" (the close button runs the same 'close' handler).
process.on('SIGUSR2', () => {
  const win = mainWindow();
  note('close main window', { found: !!win });
  win?.close();
});
// The soak driver's "Quit Conduit": the normal quit path, so its flushes and lease release run.
process.on('SIGTERM', () => {
  note('quit asked');
  app.quit();
});
app.on('activate', (_e, hasVisibleWindows) => note('activate', { hasVisibleWindows }));
app.on('second-instance', () => note('second-instance'));
app.on('browser-window-focus', (_e, win) => note('window focus', { role: role(win.webContents) }));
app.on('before-quit', () => note('before-quit'));
app.on('will-quit', () => note('will-quit'));

app.whenReady().then(() => {
  for (const event of ['suspend', 'resume', 'lock-screen', 'unlock-screen', 'shutdown']) {
    powerMonitor.on(event, () => note(`power ${event}`));
  }
  app.getAppMetrics();
  setInterval(sample, sampleMs).unref();
});

await import(pathToFileURL(mainJs).href);
