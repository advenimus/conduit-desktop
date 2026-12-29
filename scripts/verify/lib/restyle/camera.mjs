// One picture of a device: the window at twice its size (Retina), with its web pages, popup menus,
// toasts and the login picker laid over it where they sit on screen. A quiet device's windows are
// invisible, so every part is a page screenshot. The page is still before it is taken: fonts and
// images loaded, animations at their end, and nothing changing for a moment.

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { mainEval, withTimeout } from '../ui.mjs';
import { devOrigin, windowRole } from '../window-capture.mjs';
import { RULES, canonicalizeInPage, restoreInPage } from './canonical.mjs';
import { whileSaved } from './sync-mark.mjs';

export const SCALE = 2;
const QUIET_MS = 120;
const SETTLE_MAX_MS = 4_000;
const SHOT_TIMEOUT_MS = 20_000;

/** In a page: waits until it is at rest. Returns false when it still changed after `maxMs`. */
export async function settleInPage({ quietMs, maxMs }) {
  const started = performance.now();
  let changed = started;
  const watch = new MutationObserver(() => (changed = performance.now()));
  watch.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  await document.fonts.ready;
  for (const video of document.querySelectorAll('video')) {
    video.pause();
    if (video.currentTime !== 0) video.currentTime = 0;
  }
  // A GIF plays on by itself, so it is held at its first frame.
  for (const img of document.images) {
    if (!/\.gif(\?|$)/.test(img.currentSrc)) continue;
    const decoder = new ImageDecoder({ data: (await fetch(img.currentSrc)).body, type: 'image/gif' });
    const { image } = await decoder.decode({ frameIndex: 0 });
    const canvas = Object.assign(document.createElement('canvas'), { width: image.displayWidth, height: image.displayHeight });
    canvas.getContext('2d').drawImage(image, 0, 0);
    img.src = canvas.toDataURL('image/png');
  }
  await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
  // A large picture that moved in is drawn rough first and sharp a moment later.
  const large = [...document.querySelectorAll('img, video')].some((e) => e.getBoundingClientRect().width > 200);
  const quiet = large ? quietMs * 4 : quietMs;
  const endless = (a) => a.effect?.getComputedTiming().endTime === Infinity;
  try {
    while (performance.now() - started < maxMs) {
      const moving = document.getAnimations().filter((a) => a.playState === 'running' && !endless(a));
      for (const a of moving) a.finish();
      const loaded = [...document.images].every((i) => i.complete) && [...document.querySelectorAll('video')].every((v) => v.readyState >= 2 && !v.seeking);
      if (moving.length === 0 && loaded && performance.now() - changed >= quiet) return true;
      await new Promise((r) => setTimeout(r, 20));
    }
    return false;
  } finally {
    watch.disconnect();
  }
}

export function settle(page, label, { maxMs = SETTLE_MAX_MS } = {}) {
  return withTimeout(page.evaluate(settleInPage, { quietMs: QUIET_MS, maxMs }), maxMs + 5_000, `${label}: at rest`);
}

/** Where the pointer rests while a picture is taken: nothing reacts to it there, and the real pointer of whoever uses this Mac never shows. */
const REST = Object.freeze({ x: 1, y: 1 });
export const restPointer = (page) => withTimeout(page.mouse.move(REST.x, REST.y), 5_000, 'rest the pointer');

/** A screenshot of `page` at device pixels, its text canonical. */
async function pageShot(page, label, { canonical = true, transparent = false } = {}) {
  if (canonical) await withTimeout(page.evaluate(canonicalizeInPage, RULES), 5_000, `${label}: canonical text`);
  try {
    return await withTimeout(page.screenshot({ scale: 'device', animations: 'disabled', caret: 'hide', omitBackground: transparent }), SHOT_TIMEOUT_MS, `${label}: screenshot`);
  } finally {
    if (canonical) await page.evaluate(restoreInPage).catch(() => {});
  }
}

/** The device's windows and the web views on its main window: [{role, url, x, y, width, height}], offsets from the main window's page. */
export async function openParts(device) {
  const origin = devOrigin(device);
  const found = await mainEval(device, ({ BrowserWindow }) => {
    const windows = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isVisible()).map((w) => ({ id: w.id, url: w.webContents.getURL(), box: w.getContentBounds() }));
    const views = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed()).flatMap((w) => w.contentView.children
      .filter((v) => v.webContents && !v.webContents.isDestroyed() && v.webContents.id !== w.webContents.id && v.getVisible())
      .map((v) => ({ owner: w.id, url: v.webContents.getURL(), box: v.getBounds() })));
    return { windows, views };
  }, undefined, { label: 'list windows' });
  const main = found.windows.find((w) => windowRole(w.url, origin) === 'main');
  if (!main) throw new Error(`${device.name}: no main window`);
  return [
    ...found.views.filter((v) => v.owner === main.id).map((v) => ({ role: 'web', url: v.url, ...v.box })),
    ...found.windows.filter((w) => w.id !== main.id).map((w) => ({ role: windowRole(w.url, origin), url: w.url, ...w.box, x: w.box.x - main.box.x, y: w.box.y - main.box.y })),
  ];
}

async function partLayer(device, part, size, pointer) {
  const page = device.app.windows().find((p) => p !== device.page && p.url() === part.url);
  if (!page) return null;
  if (!pointer) await restPointer(page);
  await settle(page, `${device.name} ${part.role}`, { maxMs: 1_500 }).catch(() => false);
  const shot = await pageShot(page, `${device.name} ${part.role}`, { canonical: part.role !== 'menu', transparent: part.role !== 'web' });
  const meta = await sharp(shot).metadata();
  const [left, top] = [Math.round(part.x * SCALE), Math.round(part.y * SCALE)];
  const cut = { left: Math.max(0, -left), top: Math.max(0, -top) };
  const width = Math.min(meta.width - cut.left, size.width - Math.max(0, left));
  const height = Math.min(meta.height - cut.top, size.height - Math.max(0, top));
  if (width <= 0 || height <= 0) return null;
  return { input: await sharp(shot).extract({ ...cut, width, height }).png().toBuffer(), left: Math.max(0, left), top: Math.max(0, top) };
}

/**
 * Takes the picture into `file`. `parts`: the roles laid over the window. `pointer`: leave the pointer where
 * the area put it. Returns {still}: whether the page came to rest.
 */
export async function takePicture(device, file, { parts = ['web', 'menu'], pointer = false } = {}) {
  if (!pointer) await restPointer(device.page);
  const { still, main } = await whileSaved(device, async () => ({
    still: await settle(device.page, device.name),
    main: await pageShot(device.page, device.name),
  }));
  const open = (await openParts(device)).filter((p) => parts.includes(p.role));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (open.length === 0) {
    fs.writeFileSync(file, main);
    return { still };
  }
  const size = await sharp(main).metadata();
  const layers = [];
  for (const part of open) {
    const layer = await partLayer(device, part, size, pointer);
    if (layer) layers.push(layer);
  }
  await sharp(main).composite(layers).png().toFile(file);
  return { still };
}

/** The page of the device's window of `role`: 'picker' (the login picker) or 'overlay' (the messages). */
export function windowPage(device, role) {
  const origin = devOrigin(device);
  const page = device.app.windows().find((p) => windowRole(p.url(), origin) === role);
  if (!page) throw new Error(`${device.name}: no ${role} window`);
  return page;
}

/** A window of its own alone. */
export async function takeWindowPicture(device, role, file) {
  const page = windowPage(device, role);
  await restPointer(page);
  const still = await settle(page, `${device.name} ${role}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, await pageShot(page, `${device.name} ${role}`));
  return { still };
}
