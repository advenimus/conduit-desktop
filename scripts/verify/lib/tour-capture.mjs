// Footage for the first-run tour videos (src/assets/onboarding/*.webm): real frames of a quiet device's
// window, taken by Chromium's screencast while a scene drives the app with the real pointer and keyboard
// at a person's pace. Popup menus and toasts are child windows, so their own frames are laid over the main
// window at their place on screen. Each frame is cropped to the region the step talks about, found from the
// bounds of a real element, at 1:1 or 1.5:1 so the text in it reads at the tour's column width, its edges moved
// to fall between rows of text. A page has no pointer and none is drawn: every pixel of the clip comes from the app.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { launchInMode } from './restyle-flows.mjs';
import { devOrigin, windowRole } from './window-capture.mjs';
import { withStores } from './restyle-data.mjs';
import { mainEval, sleep, waitFor, withTimeout } from './ui.mjs';

// The sessions at their narrowest (480) beside the Vaults panel at its narrowest (240), with the chats pane
// hidden: the window is as wide as a clip region at 1:1, so a region never cuts a pane or a dialog in two.
export const TOUR_WIDTH = 720;
export const TOUR_HEIGHT = 640;
const TOUR_VAULT_WIDTH = 240;
export const TOUR_SCALE = 2;
// The tour shows a clip in a 720x360 CSS px slot (OnboardingWizard): a region of that size plays at 1:1,
// one of 480x240 at 1.5:1. The video is twice the slot's pixels, for Retina screens.
export const REGION = Object.freeze({ w: 720, h: 360 });
export const ZOOMS = Object.freeze([1, 1.5]);
export const CLIP = Object.freeze({ width: 1440, height: 720, fps: 20, crf: 50 });

const CHILD_ROLES = new Set(['menu', 'overlay']);
const WINDOW_POLL_MS = 120;
const POINTER_STEP_MS = 16;

/** Launches a quiet device in `mode` at device scale 2, chats hidden, the Vaults panel at 240 and the window `size`. */
export async function launchTourDevice(ctx, name, mode = 'dark', { env = {}, settings = {}, size = { w: TOUR_WIDTH, h: TOUR_HEIGHT } } = {}) {
  const d = await launchInMode(ctx, name, mode, { args: [`--force-device-scale-factor=${TOUR_SCALE}`], env, settings });
  await sizeTourWindow(d, size);
  await withStores(d, (width, s) => {
    const shell = s.sidebar.getState();
    if (shell.chatsOpen) shell.toggleChats();
    shell.setVaultWidth(width);
    shell.saveVaultWidth();
    return true;
  }, TOUR_VAULT_WIDTH, { label: 'hide chats, narrow vaults' });
  return d;
}

/** Hides the Vaults panel, so the sessions fill the window; call it once a vault is open, since opening one shows the panel. */
export function hideVaultsPanel(d) {
  return withStores(d, (_, s) => {
    const shell = s.sidebar.getState();
    if (shell.vaultsOpen) shell.toggleVaults();
    return true;
  }, null, { label: 'hide vaults' });
}

export async function sizeTourWindow(d, size = { w: TOUR_WIDTH, h: TOUR_HEIGHT }) {
  await mainEval(d, ({ BrowserWindow, screen }, size) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && !w.webContents.getURL().includes('.html'));
    win.setMinimumSize(size.w, size.h);
    win.setContentSize(size.w, size.h);
    // Against the screen's right edge, a popup menu opened in the Vaults panel flips left into the window
    // (electron/ipc/menu.ts layoutMenu), so the clip shows all of it.
    const { workArea } = screen.getDisplayMatching(win.getBounds());
    const bounds = win.getBounds();
    win.setPosition(workArea.x + workArea.width - bounds.width, workArea.y);
    return true;
  }, size, { label: 'size the window' });
  await d.page.addStyleTag({ content: '*::-webkit-scrollbar { display: none !important; }' });
  await waitFor(async () => {
    const dims = await d.page.evaluate(() => [window.innerWidth, window.innerHeight, window.devicePixelRatio]);
    return dims[0] === size.w && dims[1] === size.h;
  }, { timeoutMs: 15_000, label: `${d.name}: ${size.w}x${size.h}` });
}

const easeInOut = (p) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);

function place(start, size, span, align, pad, limit) {
  const at = align === 'start' ? start - pad : align === 'end' ? start + size + pad - span : start + size / 2 - span / 2;
  return Math.min(Math.max(0, at), limit - span);
}

/**
 * The region (CSS px) a clip shows around an element's `box`: `size` (the slot it plays in, REGION by
 * default) at `zoom` (1 or 1.5), lined up with the box's centre, or with its start or end edge plus `pad`
 * (`x` and `y` each 'center', 'start' or 'end'), and kept inside a `width` x `height` window.
 */
export function regionAround(box, { size = REGION, zoom = 1, x = 'center', y = 'center', pad = 16, width = TOUR_WIDTH, height = TOUR_HEIGHT } = {}) {
  if (!ZOOMS.includes(zoom)) throw new Error(`tour: zoom ${zoom} is not one of ${ZOOMS.join(', ')}`);
  const w = size.w / zoom;
  const h = size.h / zoom;
  return { x: place(box.x, box.w, w, x, pad, width), y: place(box.y, box.h, h, y, pad, height), w, h };
}

/**
 * regionAround(box, place), checked to leave `inset` px of the app around the box on every side: throws when
 * the box with its inset does not fit, so a crop never sits flush against what it shows.
 */
export function insetRegion(box, inset, place = {}) {
  const r = regionAround(box, place);
  const room = { left: box.x - r.x, top: box.y - r.y, right: r.x + r.w - box.x - box.w, bottom: r.y + r.h - box.y - box.h };
  const tight = Object.entries(room).filter(([, v]) => v < inset - 0.5);
  if (tight.length > 0) {
    throw new Error(`tour: ${Math.round(box.w)}x${Math.round(box.h)} leaves under ${inset}px at ${tight.map(([k, v]) => `${k} (${Math.round(v)})`).join(', ')} in a ${r.w}x${r.h} region`);
  }
  return r;
}

/** How much of `row` ({start, end}) an edge at `edge` slices off: the smaller part, 0 when the edge passes clear of it. */
const sliced = (row, edge) => (row.start < edge && edge < row.end ? Math.min(edge - row.start, row.end - edge) : 0);

/**
 * Where a span of `size` (one axis of a region) sits within `size` / 2 of `at`, inside [0, limit], holding `need`
 * (the target's span) when it fits: where its two edges slice the least off the rows in `rows` ({start, end}),
 * nearest `at` among equals. A slice under half a pixel counts as none.
 */
function clearSpan(at, size, limit, need, rows) {
  const holds = need.end - need.start <= size;
  const fits = (p) => p >= 0 && p + size <= limit && (!holds || (p <= need.start && p + size >= need.end));
  const cut = (p) => rows.reduce((sum, r) => {
    const s = sliced(r, p) + sliced(r, p + size);
    return s < 0.5 ? sum : sum + s;
  }, 0);
  let best = null;
  for (let d = 0; d <= size / 2; d++) {
    for (const p of d === 0 ? [at] : [at - d, at + d]) {
      if (!fits(p)) continue;
      const c = cut(p);
      if (best === null || c < best.cut) best = { p, cut: c };
      if (c === 0) return p;
    }
  }
  return best === null ? Math.min(Math.max(0, at), limit - size) : best.p;
}

/**
 * `region` moved the least it must so its edges cut no row of the app (`rows`: boxes of text lines, icons and
 * fields, from textRows) while it still holds `box`: a crop edge falls between rows, not through one. Where
 * every nearby place cuts some row (lines packed edge to edge, as in a terminal), it takes the one that slices
 * off the least.
 */
export function clearOfText(region, rows, box, { width = TOUR_WIDTH, height = TOUR_HEIGHT } = {}) {
  const across = (r, from, to) => r.x < to && r.x + r.w > from;
  const down = (r, from, to) => r.y < to && r.y + r.h > from;
  const yRows = rows.filter((r) => across(r, region.x, region.x + region.w)).map((r) => ({ start: r.y, end: r.y + r.h }));
  const y = clearSpan(Math.round(region.y), region.h, height, { start: box.y, end: box.y + box.h }, yRows);
  const xRows = rows.filter((r) => down(r, y, y + region.h)).map((r) => ({ start: r.x, end: r.x + r.w }));
  const x = clearSpan(Math.round(region.x), region.w, width, { start: box.x, end: box.x + box.w }, xRows);
  return { ...region, x, y };
}

// Taller than a line of the largest title: a text area, a picture or a terminal, which an edge may cut.
const ROW_MAX_PX = 40;
// The longest a region waits for the page to come to rest before it measures the rows.
const SETTLE_MAX_MS = 1500;

/**
 * The boxes (CSS px) of what a crop edge must not cut in the page: every visible line of text, each icon and
 * each field, as much of each as its scrolling ancestors show.
 */
export function textRows(page) {
  return page.evaluate(async ({ rowMax, settleMs }) => {
    // Measure the page as it comes to rest: a dialog still growing in or a picture still loading moves the rows.
    const settled = Promise.all([
      ...[...document.images].filter((img) => !img.complete).map((img) => img.decode().catch(() => undefined)),
      ...document.getAnimations()
        .filter((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime))
        .map((a) => a.finished.catch(() => undefined)),
    ]);
    await Promise.race([settled, new Promise((done) => setTimeout(done, settleMs))]);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const clip = (el, r) => {
      let { left, top, right, bottom } = r;
      for (let a = el.parentElement; a; a = a.parentElement) {
        const style = getComputedStyle(a);
        if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
        const c = a.getBoundingClientRect();
        left = Math.max(left, c.left);
        top = Math.max(top, c.top);
        right = Math.min(right, c.right);
        bottom = Math.min(bottom, c.bottom);
      }
      return right - left > 0.5 && bottom - top > 0.5 && bottom - top <= rowMax ? { x: left, y: top, w: right - left, h: bottom - top } : null;
    };
    const rows = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el || node.textContent.trim() === '' || !shown(el)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        const box = clip(el, r);
        if (box) rows.push(box);
      }
    }
    for (const el of document.querySelectorAll('svg, input, textarea, select, img')) {
      if (!shown(el)) continue;
      const box = clip(el, el.getBoundingClientRect());
      if (box) rows.push(box);
    }
    // A text area taller than a row (the chat's message box) still holds lines of text, its placeholder
    // included, which no text node shows: each line inside it is a row of its own.
    for (const el of document.querySelectorAll('textarea')) {
      if (!shown(el) || (el.value === '' && !el.placeholder)) continue;
      const style = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
      const top = r.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop) - el.scrollTop;
      const lines = Math.max(1, el.value.split('\n').length);
      for (let i = 0; i < lines; i++) {
        const y = top + i * line;
        if (y + line <= r.top || y >= r.bottom) continue;
        const box = clip(el, { left: r.left, right: r.right, top: Math.max(y, r.top), bottom: Math.min(y + line, r.bottom) });
        if (box) rows.push(box);
      }
    }
    return rows;
  }, { rowMax: ROW_MAX_PX, settleMs: SETTLE_MAX_MS });
}

/** The smallest box holding every box of `boxes`. */
export function unionBox(boxes) {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

async function startScreencast(page, onFrame, format) {
  const cdp = await page.context().newCDPSession(page);
  cdp.on('Page.screencastFrame', (f) => {
    onFrame(f.metadata.timestamp * 1000, Buffer.from(f.data, 'base64'));
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', {
    format,
    quality: 90,
    maxWidth: TOUR_WIDTH * TOUR_SCALE,
    maxHeight: TOUR_HEIGHT * TOUR_SCALE,
  });
  return async () => {
    await cdp.send('Page.stopScreencast').catch(() => {});
    await cdp.detach().catch(() => {});
  };
}

/**
 * Starts recording device `d` into `dir`: frames of the main window and its menus and toasts, the
 * pointer's path and the camera. Returns the recorder with the `human` actions a scene uses.
 */
export async function startTourRecording(d, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
  const scale = await d.page.evaluate(() => window.devicePixelRatio);
  const t0 = Date.now();
  const now = () => Date.now() - t0;
  const frames = [];
  const children = new Map();
  const windowLog = [];
  const pointer = { x: TOUR_WIDTH * 0.62, y: TOUR_HEIGHT * 0.55 };
  const camera = [];
  let seq = 0;
  const save = (source, wallMs, data, ext) => {
    seq += 1;
    const file = `${String(seq).padStart(6, '0')}-${source}.${ext}`;
    fs.writeFileSync(path.join(dir, 'frames', file), data);
    frames.push({ t: wallMs - t0, source, file });
  };
  const stops = [await startScreencast(d.page, (wall, data) => save('main', wall, data, 'jpg'), 'jpeg')];

  const origin = devOrigin(d);
  let polling = true;
  const poll = (async () => {
    while (polling) {
      try {
        const wins = await withTimeout(mainEval(d, ({ BrowserWindow }) => BrowserWindow.getAllWindows()
          .filter((w) => !w.isDestroyed() && w.isVisible())
          .map((w) => ({ id: w.id, url: w.webContents.getURL(), bounds: w.getBounds(), content: w.getContentBounds() })),
        undefined, { label: 'tour windows' }), 5_000, 'tour windows');
        const main = wins.find((w) => windowRole(w.url, origin) === 'main');
        const open = [];
        for (const w of wins) {
          const role = windowRole(w.url, origin);
          if (!CHILD_ROLES.has(role) || !main) continue;
          const key = `w${w.id}`;
          if (!children.has(key)) {
            const page = d.app.windows().find((p) => p.url() === w.url);
            if (page) {
              children.set(key, true);
              stops.push(await startScreencast(page, (wall, data) => save(key, wall, data, 'png'), 'png'));
            }
          }
          open.push({ key, x: w.bounds.x - main.content.x, y: w.bounds.y - main.content.y, w: w.bounds.width, h: w.bounds.height });
        }
        windowLog.push({ t: now(), open });
      } catch {
        // A window closing between the list and the screencast start; the next poll sees the new state.
      }
      await sleep(WINDOW_POLL_MS);
    }
  })();

  const page = d.page;
  /** The box of a real element: a locator or a selector. A point ({x, y}) is only for the pointer. */
  const boxOf = async (target) => {
    if (typeof target === 'object' && 'x' in target && !('w' in target)) return { x: target.x, y: target.y, w: 0, h: 0 };
    if (typeof target !== 'string' && typeof target?.boundingBox !== 'function') throw new Error(`tour: ${JSON.stringify(target)} is not an element; regions come from real elements`);
    const locator = typeof target === 'string' ? page.locator(target) : target;
    const box = await locator.first().boundingBox({ timeout: 15_000 });
    if (!box) throw new Error(`tour: no box for ${String(target)}`);
    return { x: box.x, y: box.y, w: box.width, h: box.height };
  };

  async function moveTo(target, { ms = 650, dx = 0.5, dy = 0.5 } = {}) {
    const box = await boxOf(target);
    const to = { x: box.x + box.w * dx, y: box.y + box.h * dy };
    const from = { x: pointer.x, y: pointer.y };
    const steps = Math.max(1, Math.round(ms / POINTER_STEP_MS));
    // A slight arc, the way a hand moves a mouse.
    const bend = { x: (to.y - from.y) * 0.08, y: (from.x - to.x) * 0.08 };
    for (let i = 1; i <= steps; i++) {
      const p = easeInOut(i / steps);
      const arc = Math.sin(Math.PI * p);
      pointer.x = from.x + (to.x - from.x) * p + bend.x * arc;
      pointer.y = from.y + (to.y - from.y) * p + bend.y * arc;
      await page.mouse.move(pointer.x, pointer.y);
      await sleep(POINTER_STEP_MS);
    }
    return box;
  }

  const cuts = [];

  /** The open popup menu window: its page and its offset from the main window's content. */
  async function openMenu() {
    return waitFor(async () => {
      const wins = await mainEval(d, ({ BrowserWindow }) => BrowserWindow.getAllWindows()
        .filter((w) => !w.isDestroyed() && w.isVisible())
        .map((w) => ({ url: w.webContents.getURL(), bounds: w.getBounds(), content: w.getContentBounds() })), undefined, { label: 'menu window' });
      const main = wins.find((w) => windowRole(w.url, origin) === 'main');
      const menu = wins.find((w) => windowRole(w.url, origin) === 'menu');
      const menuPage = menu ? d.app.windows().find((p) => p.url() === menu.url) : null;
      return menuPage ? { menuPage, x: menu.bounds.x - main.content.x, y: menu.bounds.y - main.content.y } : null;
    }, { timeoutMs: 10_000, label: `${d.name}: popup menu` });
  }

  const human = {
    page,
    now,
    moveTo,
    /** Chooses `label` in the open popup menu with the pointer (the menu is a window of its own). */
    async menuItem(label, { ms = 550 } = {}) {
      const menu = await openMenu();
      const item = menu.menuPage.getByRole('menuitem', { name: label, exact: true }).first();
      const box = await item.boundingBox({ timeout: 10_000 });
      const local = { x: box.x + Math.min(40, box.width / 3), y: box.y + box.height / 2 };
      await moveTo({ x: menu.x + local.x, y: menu.y + local.y }, { ms });
      await menu.menuPage.mouse.move(local.x, local.y);
      await sleep(260);
      await menu.menuPage.mouse.click(local.x, local.y);
      await sleep(450);
    },
    /** Points at a <select> (a locator) and picks `option` (a label); the native list is a window of the OS and never shows. */
    async choose(select, option, { after = 500 } = {}) {
      await moveTo(select);
      await sleep(250);
      await select.selectOption({ label: option });
      await sleep(after);
    },
    /** Runs `fn` with the time it takes cut from the clip (waiting on sync or the server). */
    async offCamera(fn) {
      // Before the first focus the clip has shown nothing, so a cut there starts with the recording.
      const from = camera.length === 0 ? 0 : now();
      try {
        return await fn();
      } finally {
        cuts.push({ from, to: now() });
      }
    },
    async pause(ms) {
      await sleep(ms);
    },
    async click(target, opts = {}) {
      await moveTo(target, opts);
      await sleep(opts.hover ?? 140);
      await page.mouse.down();
      await sleep(70);
      await page.mouse.up();
      await sleep(opts.after ?? 350);
    },
    async dblclick(target, opts = {}) {
      await moveTo(target, opts);
      await sleep(160);
      await page.mouse.dblclick(pointer.x, pointer.y, { delay: 60 });
      await sleep(opts.after ?? 400);
    },
    async rightClick(target, opts = {}) {
      await moveTo(target, opts);
      await sleep(160);
      await page.mouse.click(pointer.x, pointer.y, { button: 'right' });
      await sleep(opts.after ?? 500);
    },
    async drag(from, to, { ms = 900 } = {}) {
      await moveTo(from);
      await sleep(150);
      await page.mouse.down();
      await sleep(120);
      await moveTo(to, { ms });
      await sleep(250);
      await page.mouse.up();
      await sleep(400);
    },
    async type(text, { delay = 85, after = 300 } = {}) {
      for (const ch of text) {
        await page.keyboard.type(ch);
        await sleep(delay + Math.round(Math.random() * delay * 0.6));
      }
      await sleep(after);
    },
    async press(key, { after = 350 } = {}) {
      await page.keyboard.press(key);
      await sleep(after);
    },
    /**
     * Moves the camera over `ms` to the region around `target`: a locator or selector, or a list of them for
     * the box around all. Options as regionAround (zoom, x, y, pad); the region then moves the least it must so
     * its edges cut no text (clearOfText). The first focus places the camera at once.
     */
    async focus(target, { ms = 700, wait = true, ...place } = {}) {
      const targets = Array.isArray(target) ? target : [target];
      const box = unionBox(await Promise.all(targets.map(boxOf)));
      const rect = clearOfText(regionAround(box, place), await textRows(page), box, place);
      const first = camera.length === 0;
      camera.push({ t: first ? 0 : now(), rect, ms: first ? 0 : ms });
      if (wait && !first) await sleep(ms);
    },
  };

  return {
    human,
    async stop() {
      await sleep(300);
      polling = false;
      await poll;
      for (const stop of stops) await stop();
      if (camera.length === 0) throw new Error('tour: the scene never chose a region (human.focus)');
      const manifest = { width: TOUR_WIDTH, height: TOUR_HEIGHT, scale, end: now(), frames, windows: windowLog, camera, cuts };
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
      return manifest;
    },
  };
}

function cameraAt(camera, t) {
  let rect = camera[0].rect;
  for (let i = 1; i < camera.length; i++) {
    const k = camera[i];
    if (t < k.t) break;
    const p = k.ms > 0 ? Math.min(1, (t - k.t) / k.ms) : 1;
    const e = easeInOut(p);
    const from = rect;
    rect = { x: from.x + (k.rect.x - from.x) * e, y: from.y + (k.rect.y - from.y) * e, w: from.w + (k.rect.w - from.w) * e, h: from.h + (k.rect.h - from.h) * e };
    if (p < 1) break;
    rect = k.rect;
  }
  return rect;
}

function lastBefore(list, t) {
  let found = null;
  for (const item of list) {
    if (item.t > t) break;
    found = item;
  }
  return found;
}

/**
 * Renders a recording made by startTourRecording into a VP9 .webm at `out`, CLIP.width x CLIP.height
 * and CLIP.fps, trimmed to [from, to] ms of the recording.
 */
export async function renderTourClip(dir, out, { from = 0, to = null, crf = CLIP.crf } = {}) {
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const end = to ?? m.end;
  const mains = m.frames.filter((f) => f.source === 'main');
  const childFrames = new Map();
  for (const f of m.frames.filter((x) => x.source !== 'main')) {
    if (!childFrames.has(f.source)) childFrames.set(f.source, []);
    childFrames.get(f.source).push(f);
  }
  const render = path.join(dir, 'render');
  fs.rmSync(render, { recursive: true, force: true });
  fs.mkdirSync(render);
  const step = 1000 / CLIP.fps;
  const baseW = Math.round(m.width * m.scale);
  const baseH = Math.round(m.height * m.scale);
  let n = 0;
  const cuts = m.cuts ?? [];
  for (let t = from; t <= end; t += step) {
    const cut = cuts.find((c) => t >= c.from && t < c.to);
    if (cut) {
      t = cut.to - step;
      continue;
    }
    const base = lastBefore(mains, t) ?? mains[0];
    let img = fs.readFileSync(path.join(dir, 'frames', base.file));
    const open = lastBefore(m.windows, t)?.open ?? [];
    const layers = [];
    for (const w of open) {
      const shot = lastBefore(childFrames.get(w.key) ?? [], t);
      if (!shot) continue;
      const box = { left: Math.round(w.x * m.scale), top: Math.round(w.y * m.scale), width: Math.round(w.w * m.scale), height: Math.round(w.h * m.scale) };
      // A popup may reach past the window's edge, where the window shows none of it.
      const left = Math.max(0, box.left);
      const top = Math.max(0, box.top);
      const width = Math.min(box.left + box.width, baseW) - left;
      const height = Math.min(box.top + box.height, baseH) - top;
      if (width <= 0 || height <= 0) continue;
      const buf = await sharp(path.join(dir, 'frames', shot.file)).resize(box.width, box.height)
        .extract({ left: left - box.left, top: top - box.top, width, height }).png().toBuffer();
      layers.push({ input: buf, left, top });
    }
    if (layers.length > 0) img = await sharp(img).composite(layers).png().toBuffer();
    const cam = cameraAt(m.camera, t);
    const region = {
      left: Math.round(cam.x * m.scale),
      top: Math.round(cam.y * m.scale),
      width: Math.round(cam.w * m.scale),
      height: Math.round(cam.h * m.scale),
    };
    const frame = await sharp(img).extract(region).resize(CLIP.width, CLIP.height).png().toBuffer();
    n += 1;
    fs.writeFileSync(path.join(render, `${String(n).padStart(5, '0')}.png`), frame);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-framerate', String(CLIP.fps), '-i', path.join(render, '%05d.png'),
    '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(crf), '-row-mt', '1', '-deadline', 'good', '-cpu-used', '2',
    '-pix_fmt', 'yuv420p', '-an', out,
  ]);
  fs.rmSync(render, { recursive: true, force: true });
  return { frames: n, seconds: n / CLIP.fps, bytes: fs.statSync(out).size };
}
