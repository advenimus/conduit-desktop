// Plumbing of the trust suite: a device whose main-process clock the harness moves, a restart that
// keeps the moved time, and closing the window to the tray and opening it again from the tray menu.

import { mainEval, waitFor } from './ui.mjs';
import { closeWindow } from './startup-flows.mjs';

const SHOW_LABEL = 'Show Conduit';

/** A device with the movable clock (launcher CV_CLOCK), starting `clockOffsetMs` ahead of real time. */
export function launchTrustDevice(ctx, name, { clockOffsetMs = 0, env = {}, ...opts } = {}) {
  return ctx.launchDevice(name, { ...opts, env: { ...env, CV_CLOCK: String(clockOffsetMs) } });
}

/** How far the device's main-process clock is ahead of real time, in ms. */
export function clockOffset(device) {
  return mainEval(device, () => {
    if (!globalThis.__cvClock) throw new Error('the device was launched without CV_CLOCK');
    return globalThis.__cvClock.offsetMs();
  }, undefined, { label: 'read clock offset' });
}

/** Date.now() in the device's main process. */
export function mainNow(device) {
  return mainEval(device, () => Date.now(), undefined, { label: 'read main clock' });
}

/** Moves the main-process wall clock forward `ms`; returns the new offset. Timers do not fire early. */
export function advanceClock(device, ms) {
  return mainEval(device, (_electron, by) => {
    if (!globalThis.__cvClock) throw new Error('the device was launched without CV_CLOCK');
    return globalThis.__cvClock.advance(by);
  }, ms, { label: `advance clock ${ms} ms` });
}

/**
 * The computer sleeps for `ms`: powerMonitor 'suspend', the wall clock jumps, then 'resume', as a real
 * sleep reports it. Returns the new offset.
 */
export function sleepGap(device, ms) {
  return mainEval(device, ({ powerMonitor }, by) => {
    if (!globalThis.__cvClock) throw new Error('the device was launched without CV_CLOCK');
    powerMonitor.emit('suspend');
    const offset = globalThis.__cvClock.advance(by);
    powerMonitor.emit('resume');
    return offset;
  }, ms, { label: `sleep gap ${ms} ms` });
}

/** Quits the app normally and starts it again under the same name; a moved clock stays moved. */
export async function restartDevice(ctx, device, opts = {}) {
  const moved = await mainEval(device, () => globalThis.__cvClock?.offsetMs() ?? null, undefined, { label: 'clock before restart' });
  const status = await ctx.quitDevice(device);
  if (status !== 'quit') throw new Error(`${device.name}: the app did not quit normally (${status})`);
  const env = moved === null ? opts.env : { ...opts.env, CV_CLOCK: String(moved) };
  return ctx.launchDevice(device.name, { ...opts, ...(env ? { env } : {}) });
}

/** {visible, menu, toolTip, title} of the main window and the tray the app made. */
export function trayState(device) {
  return mainEval(device, ({ BrowserWindow }, url) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL() === url);
    const rec = globalThis.__cvTray;
    return {
      visible: win ? win.isVisible() : null,
      menu: rec?.menu ? rec.menu.items.filter((i) => i.type !== 'separator').map((i) => i.label) : [],
      toolTip: rec?.toolTip ?? null,
      title: rec?.title ?? null,
    };
  }, device.page.url(), { label: 'read tray' });
}

/** The window's close button: today's close handler runs and the window hides to the tray. */
export function closeToTray(device) {
  return closeWindow(device);
}

/**
 * Opens the window again from the tray: the menu's "Show Conduit" on macOS, a tray click elsewhere.
 * A quiet device shows inactive and macOS may not report 'show'; then it is sent as a real show sends
 * it (as startup-flows showWindow does). Resolves once the window is visible.
 */
export async function reopenFromTray(device) {
  const how = await mainEval(device, async ({ BrowserWindow }, { url, label }) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL() === url);
    const rec = globalThis.__cvTray;
    if (!win || !rec?.tray) throw new Error('no main window or no tray');
    let emitted = false;
    win.once('show', () => {
      emitted = true;
    });
    const item = rec.menu?.items.find((i) => i.label === label);
    if (process.platform === 'darwin' && item) item.click();
    else rec.tray.emit('click');
    await new Promise((r) => setTimeout(r, 500));
    if (!emitted) win.emit('show');
    return item && process.platform === 'darwin' ? `menu "${label}"` : 'tray click';
  }, { url: device.page.url(), label: SHOW_LABEL }, { label: 'reopen from tray' });
  await waitFor(async () => (await trayState(device)).visible === true, { timeoutMs: 10_000, label: `${device.name}: window visible again` });
  return how;
}

/** True while the device's Electron process is alive. */
export function processAlive(device) {
  try {
    process.kill(device.pid, 0);
    return true;
  } catch {
    return false;
  }
}
