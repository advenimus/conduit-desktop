// Shared plumbing for the UX review scripts (not shipped): one run, one private Vite, a scenario
// context, window sizing and page screenshots into .verify/ux-review/<set>/<mode>/.

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { buildForRun, startVite } from '../lib/app.mjs';
import { scenarioContext } from '../lib/context.mjs';
import { createRunContext, freePort, installSignalHandlers, VERIFY_DIR } from '../lib/run-context.mjs';
import { ensureLocalAppwrite, deleteTestUsers } from '../lib/backend.mjs';
import { mainEval, sleep } from '../lib/ui.mjs';
import { captureWindow } from '../lib/window-capture.mjs';

export const SIZES = Object.freeze({ normal: [1440, 900], small: [1024, 700], wide: [1920, 1080] });
const BUTTON_D = 12;
const BUTTON_STEP = 20;
const BUTTON_COLORS = ['#ff5f57', '#febc2e', '#28c840'];

export function parseArgs(argv) {
  const get = (k, d) => {
    const i = argv.indexOf(`--${k}`);
    return i === -1 ? d : argv[i + 1];
  };
  return { part: get('part', 'main'), mode: get('mode', 'dark'), sizes: get('sizes', 'normal').split(',') };
}

export async function harness(fn) {
  const run = createRunContext();
  installSignalHandlers(run);
  let code = 0;
  try {
    await ensureLocalAppwrite((m) => console.log(`[appwrite] ${m}`));
    run.onCleanup('delete test users', deleteTestUsers);
    const mainJs = await buildForRun(run);
    const vite = await startVite(run, await freePort());
    const log = (m) => console.log(`[ux] ${m}`);
    log.file = (name) => run.logPath(name);
    const { ctx, close } = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log });
    try {
      await fn(ctx);
    } finally {
      await close();
    }
  } catch (err) {
    console.error(`[ux] FAILED: ${err.stack ?? err.message}`);
    code = 1;
  } finally {
    await run.runCleanup();
  }
  return code;
}

export async function setSize(d, size) {
  const [w, h] = SIZES[size];
  const origin = new URL(d.page.url()).origin;
  const res = await mainEval(d, ({ BrowserWindow, screen }, [ww, hh, origin]) => {
    const win = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(origin) && !/\.html(\?|#|$)/.test(x.webContents.getURL().slice(origin.length)));
    win.setContentSize(ww, hh);
    return { work: screen.getPrimaryDisplay().workAreaSize, got: win.getContentSize() };
  }, [w, h, origin], { label: `size ${size}` });
  await sleep(600);
  const inner = await d.page.evaluate(() => [window.innerWidth, window.innerHeight]);
  if (inner[0] !== w || inner[1] !== h) console.log(`[ux] size ${size}: asked ${w}x${h}, page is ${inner.join('x')} (screen work area ${JSON.stringify(res.work)})`);
  return inner;
}

async function buttons(d) {
  const origin = new URL(d.page.url()).origin;
  return mainEval(d, ({ BrowserWindow }, origin) => {
    const win = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().startsWith(origin) && !/\.html(\?|#|$)/.test(x.webContents.getURL().slice(origin.length)));
    if (!win) return null;
    return { pos: win.getWindowButtonPosition?.() ?? null, frame: win.getBounds(), content: win.getContentBounds() };
  }, origin, { label: 'window buttons' });
}

async function drawButtons(file, b) {
  if (!b?.pos) return;
  const top = b.content.y - b.frame.y;
  const circles = BUTTON_COLORS.map((c, i) => `<circle cx="${b.pos.x + i * BUTTON_STEP + BUTTON_D / 2}" cy="${b.pos.y - top + BUTTON_D / 2}" r="${BUTTON_D / 2}" fill="${c}"/>`).join('');
  const meta = await sharp(file).metadata();
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${meta.width}" height="${meta.height}">${circles}</svg>`);
  fs.writeFileSync(file, await sharp(file).composite([{ input: svg, top: 0, left: 0 }]).png().toBuffer());
}

export function recorder(set, mode) {
  const dir = path.join(VERIFY_DIR, 'ux-review', set, mode);
  fs.mkdirSync(dir, { recursive: true });
  let seq = 0;
  return {
    dir,
    async shot(d, size, name, { wait = 500 } = {}) {
      seq += 1;
      const file = path.join(dir, `${size}-${String(seq).padStart(2, '0')}-${name}.png`);
      await sleep(wait);
      await captureWindow(d, file, { method: 'page' });
      await drawButtons(file, await buttons(d)).catch(() => {});
      console.log(`[ux] shot ${path.relative(VERIFY_DIR, file)}`);
      return file;
    },
  };
}

export { deleteTestUsers };

/** The top 38px band of the page: how much of it drags the window, in compact segments. */
export async function dragSummary(d) {
  return d.page.evaluate(() => {
    const y = 18;
    const segs = [];
    for (let x = 0; x < window.innerWidth; x += 4) {
      const el = document.elementFromPoint(x, y);
      let region = 'none';
      for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
        const r = getComputedStyle(n).getPropertyValue('-webkit-app-region');
        if (r === 'drag' || r === 'no-drag') { region = r; break; }
      }
      const last = segs[segs.length - 1];
      if (last && last.region === region) last.to = x; else segs.push({ region, from: x, to: x });
    }
    const total = { drag: 0, 'no-drag': 0, none: 0 };
    for (const s of segs) total[s.region] += s.to - s.from + 4;
    return { total, segs: segs.length <= 6 ? segs : `${segs.length} segments` };
  });
}

/** Text with a WCAG contrast under 4.5 (3 for text 18px and up), grouped by colour pair, worst first. */
export async function contrastProbe(d, { scope = 'body', limit = 8, all = false } = {}) {
  return d.page.evaluate(([scopeSel, max, showAll]) => {
    const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
    const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
    const bgOf = (el) => { const stack = []; for (let n = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break; } } let base = { r: 17, g: 18, b: 20, a: 1 }; if (stack.length && stack[stack.length - 1].a < 1) { const bodyBg = parse(getComputedStyle(document.body).backgroundColor); if (bodyBg && bodyBg.a > 0) base = bodyBg; } for (const c of stack.reverse()) base = over(c, base); return base; };
    const groups = new Map();
    const root = document.querySelector(scopeSel) ?? document.body;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const text = t.textContent.trim();
      if (!text) continue;
      const el = t.parentElement;
      if (!el || el.closest('script,style,svg') || el.getClientRects().length === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.opacity === '0') continue;
      const fgRaw = parse(cs.color); if (!fgRaw) continue;
      const bg = bgOf(el);
      const fg = over({ ...fgRaw, a: fgRaw.a * Number(cs.opacity) }, bg);
      const l1 = lum(fg), l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const size = parseFloat(cs.fontSize);
      const need = size >= 18 || (size >= 14 && Number(cs.fontWeight) >= 700) ? 3 : 4.5;
      if (ratio >= need && !showAll) continue;
      const key = `${cs.color}|rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})|${size}`;
      const g = groups.get(key) ?? { ratio: Math.round(ratio * 100) / 100, need, size, fg: cs.color, bg: `rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})`, count: 0, samples: [] };
      g.count += 1; if (g.samples.length < 3) g.samples.push(text.slice(0, 40));
      groups.set(key, g);
    }
    return [...groups.values()].sort((a, b) => a.ratio - b.ratio).slice(0, max);
  }, [scope, limit, all]);
}
