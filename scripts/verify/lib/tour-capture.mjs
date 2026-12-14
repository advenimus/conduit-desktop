// Footage for the first-run tour videos (src/assets/onboarding/*.webm): real frames of a quiet device's
// window, taken by Chromium's screencast while a scene drives the app with the real pointer and keyboard
// at a person's pace. Popup menus and toasts are child windows, so their own frames are laid over the main
// window at their place on screen. The pointer itself is not part of a page, so the rendered clip draws an
// arrow where the harness moved it. Nothing else is drawn: every pixel of the app comes from the app.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { launchInMode } from './restyle-flows.mjs';
import { devOrigin, windowRole } from './window-capture.mjs';
import { mainEval, sleep, waitFor, withTimeout } from './ui.mjs';

export const TOUR_WIDTH = 1280;
export const TOUR_HEIGHT = 720;
export const TOUR_SCALE = 2;
export const CLIP = Object.freeze({ width: 768, height: 432, fps: 20 });

const CHILD_ROLES = new Set(['menu', 'overlay']);
const WINDOW_POLL_MS = 120;
const POINTER_STEP_MS = 16;
const CURSOR_CSS_HEIGHT = 22;

/** Launches a quiet device in `mode` at 1280x720 (16:9, the tour's frame) and device scale 2. */
export async function launchTourDevice(ctx, name, mode = 'dark', { env = {}, settings = {} } = {}) {
  const d = await launchInMode(ctx, name, mode, { args: [`--force-device-scale-factor=${TOUR_SCALE}`], env, settings });
  await sizeTourWindow(d);
  return d;
}

export async function sizeTourWindow(d) {
  await mainEval(d, ({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && !w.webContents.getURL().includes('.html'));
    win.setMinimumSize(size.w, size.h);
    win.setContentSize(size.w, size.h);
    return true;
  }, { w: TOUR_WIDTH, h: TOUR_HEIGHT }, { label: 'size the window' });
  await d.page.addStyleTag({ content: '*::-webkit-scrollbar { display: none !important; }' });
  await waitFor(async () => {
    const dims = await d.page.evaluate(() => [window.innerWidth, window.innerHeight, window.devicePixelRatio]);
    return dims[0] === TOUR_WIDTH && dims[1] === TOUR_HEIGHT;
  }, { timeoutMs: 15_000, label: `${d.name}: ${TOUR_WIDTH}x${TOUR_HEIGHT}` });
}

const FULL = Object.freeze({ x: 0, y: 0, w: TOUR_WIDTH, h: TOUR_HEIGHT });
const easeInOut = (p) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2);

/** A 16:9 rect (CSS px) around `box` with `pad`, at least `minW` wide, kept inside the window. */
export function frameAround(box, { pad = 40, minW = 560 } = {}) {
  const aspect = TOUR_WIDTH / TOUR_HEIGHT;
  let w = Math.max(minW, box.w + 2 * pad, (box.h + 2 * pad) * aspect);
  w = Math.min(w, TOUR_WIDTH);
  const h = w / aspect;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const x = Math.min(Math.max(0, cx - w / 2), TOUR_WIDTH - w);
  const y = Math.min(Math.max(0, cy - h / 2), TOUR_HEIGHT - h);
  return { x, y, w, h };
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
  const pointer = { x: TOUR_WIDTH * 0.62, y: TOUR_HEIGHT * 0.55, log: [] };
  const camera = [{ t: 0, rect: { ...FULL }, ms: 0 }];
  let seq = 0;
  const save = (source, wallMs, data, ext) => {
    seq += 1;
    const file = `${String(seq).padStart(6, '0')}-${source}.${ext}`;
    fs.writeFileSync(path.join(dir, 'frames', file), data);
    frames.push({ t: wallMs - t0, source, file });
  };
  const stops = [await startScreencast(d.page, (wall, data) => save('main', wall, data, 'jpg'), 'jpeg')];
  pointer.log.push({ t: 0, x: pointer.x, y: pointer.y });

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
  const boxOf = async (target) => {
    if (typeof target === 'object' && 'x' in target && !('w' in target)) return { x: target.x, y: target.y, w: 0, h: 0 };
    if (typeof target === 'object' && 'w' in target) return target;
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
      pointer.log.push({ t: now(), x: pointer.x, y: pointer.y });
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
      const item = menu.menuPage.locator('[role=menuitem]').filter({ hasText: new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) }).first();
      const box = await item.boundingBox({ timeout: 10_000 });
      const local = { x: box.x + Math.min(40, box.width / 3), y: box.y + box.height / 2 };
      await moveTo({ x: menu.x + local.x, y: menu.y + local.y }, { ms });
      await menu.menuPage.mouse.move(local.x, local.y);
      await sleep(260);
      pointer.log.push({ t: now(), x: pointer.x, y: pointer.y, down: true });
      await menu.menuPage.mouse.click(local.x, local.y);
      pointer.log.push({ t: now(), x: pointer.x, y: pointer.y });
      await sleep(450);
    },
    /** Points at a <select> and picks `option` (a label); the native list itself is never drawn. */
    async choose(selector, option, { after = 500 } = {}) {
      await moveTo(selector);
      await sleep(250);
      await page.locator(selector).first().selectOption({ label: option });
      await sleep(after);
    },
    /** Runs `fn` with the time it takes cut from the clip (waiting on sync or the server). */
    async offCamera(fn) {
      const from = now();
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
      pointer.log.push({ t: now(), x: pointer.x, y: pointer.y, down: true });
      await sleep(70);
      await page.mouse.up();
      pointer.log.push({ t: now(), x: pointer.x, y: pointer.y });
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
    /** Moves the camera to `target` (a selector, locator or CSS rect) over `ms`; null shows the whole window. */
    async focus(target, { pad = 40, minW = 560, ms = 700, wait = true } = {}) {
      const rect = target === null ? { ...FULL } : frameAround(await boxOf(target), { pad, minW });
      camera.push({ t: now(), rect, ms });
      if (wait) await sleep(ms);
    },
  };

  return {
    human,
    async stop() {
      await sleep(300);
      polling = false;
      await poll;
      for (const stop of stops) await stop();
      const manifest = { width: TOUR_WIDTH, height: TOUR_HEIGHT, scale, end: now(), frames, windows: windowLog, pointer: pointer.log, camera, cuts };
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

function pointerAt(log, t) {
  let last = log[0];
  for (const p of log) {
    if (p.t > t) break;
    last = p;
  }
  return last;
}

function lastBefore(list, t) {
  let found = null;
  for (const item of list) {
    if (item.t > t) break;
    found = item;
  }
  return found;
}

// The macOS arrow, in a 14x22 box with its point at (1, 1).
const ARROW = 'M1 1 L1 17.5 L5 13.6 L7.8 20 L10.6 18.8 L7.9 12.6 L13.2 12.6 Z';

function cursorSvg(height) {
  const s = height / 22;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(15 * s)}" height="${Math.ceil(22 * s)}"><g transform="scale(${s})"><path d="${ARROW}" fill="#000" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/></g></svg>`);
}

/**
 * Renders a recording made by startTourRecording into a VP9 .webm at `out`, CLIP.width x CLIP.height
 * and CLIP.fps, trimmed to [from, to] ms of the recording.
 */
export async function renderTourClip(dir, out, { from = 0, to = null, crf = 40 } = {}) {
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
      const buf = await sharp(path.join(dir, 'frames', shot.file)).resize(Math.round(w.w * m.scale), Math.round(w.h * m.scale)).png().toBuffer();
      layers.push({ input: buf, left: Math.round(w.x * m.scale), top: Math.round(w.y * m.scale) });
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
    const p = pointerAt(m.pointer, t);
    const zoom = CLIP.width / cam.w;
    const height = Math.max(12, Math.round(CURSOR_CSS_HEIGHT * zoom * (p.down ? 0.9 : 1)));
    const left = Math.round((p.x - cam.x) * zoom - height / 22);
    const top = Math.round((p.y - cam.y) * zoom - height / 22);
    const cursor = cursorSvg(height);
    const inside = left > -height && top > -height && left < CLIP.width && top < CLIP.height;
    const composed = inside ? await sharp(frame).composite([{ input: cursor, left: Math.max(0, left), top: Math.max(0, top) }]).png().toBuffer() : frame;
    n += 1;
    fs.writeFileSync(path.join(render, `${String(n).padStart(5, '0')}.png`), composed);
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
