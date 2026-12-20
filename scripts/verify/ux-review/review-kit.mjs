// Shared plumbing of the chat UX review (not shipped): sizing the window, naming and saving shots,
// measuring layout, and the selectors every section uses.

import fs from 'node:fs';
import path from 'node:path';
import { captureWindow } from '../lib/window-capture.mjs';
import { launchInMode } from '../lib/restyle-flows.mjs';
import { mainEval, sleep, waitFor } from '../lib/ui.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';
import { overlayPage, toasts } from '../lib/ui-forms.mjs';

export const PASSWORD = 'ux-review-password-1';
export const SIZES = Object.freeze({ normal: { w: 1440, h: 900 }, small: { w: 1024, h: 700 } });

export const CHAT = '[data-cv-chat]';
export const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
export const SEND = `${CHAT} button[aria-label="Send"]`;
export const CARD = `${CHAT} [data-cv-chat-question]`;
export const MODE = `${CHAT} button[data-cv-chat-mode-button]`;
export const LIST = '[data-cv-chat-list]';
export const ROW = (id) => `${LIST} [data-cv-chat-entry="${id}"]`;
export const CHAT_TAB = '[data-tabbar] [data-cv-tab="__chat__"]';

/** Collects shots and measurements of one run; writes INDEX.json beside the images. */
export function recorder({ outDir, mode, size }) {
  fs.mkdirSync(outDir, { recursive: true });
  const shots = [];
  const notes = [];
  return {
    shots,
    notes,
    outDir,
    mode,
    size,
    tag: `${size}-${mode}`,
    async shot(d, name, what) {
      const file = `${size}-${mode}-${name}.png`;
      await sleep(350);
      await captureWindow(d, path.join(outDir, file), { method: 'page' });
      shots.push({ file, what });
      const live = await toasts(d).catch(() => []);
      if (live.length > 0) {
        const toastFile = file.replace(/\.png$/, '-toast.png');
        await overlayPage(d).screenshot({ path: path.join(outDir, toastFile), omitBackground: true }).catch(() => {});
        shots.push({ file: toastFile, what: `Toast on screen: ${live.map((t) => t.title).join('; ')}` });
      }
      return file;
    },
    note(key, value) {
      notes.push({ key: `${size}-${mode}-${key}`, value });
    },
    write() {
      const file = path.join(outDir, `INDEX-${size}-${mode}.json`);
      const old = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { shots: [], notes: [] };
      const merge = (before, now, key) => [...before.filter((b) => !now.some((n) => n[key] === b[key])), ...now];
      fs.writeFileSync(file, JSON.stringify({ shots: merge(old.shots, shots, 'file'), notes: merge(old.notes, notes, 'key') }, null, 2));
    },
  };
}

/** Launches a quiet device in `mode`, sized to `size`, in local mode with a vault open. */
export async function launchReviewDevice(ctx, rec, prefix, standIns, { settings = {}, env = {}, vaultDirs = [prefix, `${rec.size}-${rec.mode}`], createVault = true, enterLocal = true } = {}) {
  const name = `${prefix}${rec.size[0]}`;
  const d = await launchInMode(ctx, name, rec.mode, { env: { ...(standIns?.env ?? {}), ...env }, settings });
  const { w, h } = SIZES[rec.size];
  await mainEval(d, ({ BrowserWindow }, s) => {
    const win = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && !x.webContents.getURL().includes('.html'));
    win.setMinimumSize(Math.min(s.w, 1024), Math.min(s.h, 700));
    win.setContentSize(s.w, s.h);
    win.center();
  }, { w, h }, { label: 'size the window' });
  await waitFor(async () => {
    const dims = await d.page.evaluate(() => [window.innerWidth, window.innerHeight]);
    return dims[0] === w && dims[1] === h;
  }, { timeoutMs: 15_000, label: `${name}: ${w}x${h}` });
  if (enterLocal) await ctx.flows.enterLocalMode(d);
  if (createVault) await ctx.flows.createVault(d, vaultAt(ctx, ...vaultDirs), PASSWORD);
  return d;
}

export async function openChatTab(ctx, d) {
  await ctx.ui.clickSelector(d, CHAT_TAB);
  await ctx.ui.waitForText(d, 'Chat with');
}

export async function sendAndWaitForReply(ctx, d, text, replies) {
  await ctx.ui.typeInto(d, MESSAGE_BOX, text);
  await ctx.ui.clickSelector(d, SEND);
  await ctx.ui.waitFor(async () => {
    const s = await chatState(d);
    return s?.agent.length === replies && s.status === 'ready' && !s.card;
  }, { label: `reply ${replies}` });
}

export async function sendOnly(ctx, d, text) {
  await ctx.ui.typeInto(d, MESSAGE_BOX, text);
  await ctx.ui.clickSelector(d, SEND);
}

export function chatState(d) {
  return d.page.evaluate(({ chat, card }) => {
    const root = document.querySelector(chat);
    if (!root) return null;
    const shown = (sel) => [...root.querySelectorAll(sel)].filter((el) => !el.closest('[data-cv-chat-hidden]'));
    const texts = (sel) => shown(sel).map((el) => el.innerText.trim());
    // The reply's own text: thinking rows show only a label, which is not part of the reply.
    const replyText = (el) => {
      const thinking = [...el.querySelectorAll('[data-cv-chat-thinking]')];
      for (const row of thinking) row.style.display = 'none';
      const text = el.innerText.trim();
      for (const row of thinking) row.style.display = '';
      return text;
    };
    return {
      user: texts('[data-cv-chat-user]'),
      agent: shown('[data-cv-chat-agent]').map(replyText),
      notes: texts('[data-cv-chat-note]'),
      status: root.querySelector('[data-cv-chat-status]')?.getAttribute('data-cv-chat-status') ?? null,
      card: root.querySelector(card)?.getAttribute('data-cv-chat-question') ?? null,
    };
  }, { chat: CHAT, card: CARD });
}

export async function waitForCard(ctx, d) {
  return ctx.ui.waitFor(async () => (await chatState(d))?.card ?? null, { label: 'a question card' });
}

export async function answer(ctx, d, label) {
  await ctx.ui.clickText(d, label, { exact: true, selector: `${CARD} button` });
}

export function chatList(d) {
  return d.page.evaluate((list) => [...document.querySelectorAll(`${list} [data-cv-chat-group]`)].map((g) => ({
    group: g.getAttribute('data-cv-chat-group'),
    rows: [...g.querySelectorAll('[data-cv-chat-entry]')].map((r) => ({ id: r.getAttribute('data-cv-chat-entry'), title: r.querySelector('[data-cv-chat-title]')?.innerText ?? null, activity: r.getAttribute('data-cv-chat-activity') })),
  })), LIST);
}

/** The list row of the chat whose first message is `prompt`; its title drops the message's closing punctuation. */
export async function rowByTitle(d, prompt) {
  const title = prompt.replace(/[\s.,;:!?…]+$/, '') || prompt;
  return (await chatList(d)).flatMap((g) => g.rows.map((r) => ({ ...r, group: g.group }))).find((r) => r.title === title) ?? null;
}

/** Header layout facts: does it overflow or clip, which controls sit where. */
export function headerMetrics(d) {
  return d.page.evaluate((chat) => {
    const header = document.querySelector(`${chat} [data-cv-chat-header]`);
    if (!header) return null;
    const box = header.getBoundingClientRect();
    const kids = [...header.querySelectorAll('h1, [data-cv-chat-status], [data-cv-chat-provider], [data-cv-chat-model], [data-cv-chat-mode], [data-cv-chat-reach], [data-cv-chat-sign-in], button')].map((el) => {
      const r = el.getBoundingClientRect();
      return {
        what: el.getAttribute('aria-label') ?? el.getAttributeNames().find((n) => n.startsWith('data-cv-')) ?? el.tagName,
        x: Math.round(r.x), w: Math.round(r.width), h: Math.round(r.height),
        clipped: el.scrollWidth > el.clientWidth + 1,
        past: Math.round(r.right - box.right),
        text: (el.innerText ?? '').trim().slice(0, 40),
      };
    });
    return { headerW: Math.round(box.width), headerH: Math.round(box.height), scrollOverflow: header.scrollWidth > header.clientWidth + 1, kids };
  }, CHAT);
}

/** Tab stops from the current focus: the element, and whether it shows any focus indicator. */
export async function focusStops(d, count) {
  const stops = [];
  for (let i = 0; i < count; i++) {
    await d.page.keyboard.press('Tab');
    stops.push(await d.page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return { tag: 'body' };
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName.toLowerCase(),
        label: el.getAttribute('aria-label') ?? el.getAttribute('title') ?? (el.textContent ?? '').trim().slice(0, 30),
        outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`,
        shadow: cs.boxShadow === 'none' ? null : cs.boxShadow.slice(0, 80),
        rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)],
      };
    }));
  }
  return stops;
}

/** Sends a chat event to the open window, as the main process would. */
export function injectChatEvent(d, envelope) {
  return mainEval(d, ({ BrowserWindow }, e) => {
    const win = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && !x.webContents.getURL().includes('.html'));
    win.webContents.send('chat:event', e);
  }, envelope, { label: 'inject a chat event' });
}

export async function currentChatId(ctx, d) {
  const { chats } = await ctx.ui.invoke(d, 'chat_list');
  return chats[0]?.chatId ?? null;
}

/** Text under the WCAG AA ratio inside `selector`: [{text, ratio, size, color, bg}], worst first, one per distinct text. */
export function contrastReport(d, selector, floor = 0) {
  return d.page.evaluate(({ root, floor }) => {
    const parse = (c) => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r, g, b, a };
    };
    const lum = ({ r, g, b }) => {
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
    const bgOf = (el) => {
      const stack = [];
      for (let n = el; n; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0) stack.push(c);
        if (c && c.a === 1) break;
      }
      return stack.reverse().reduce((acc, c) => over(c, acc), { r: 255, g: 255, b: 255, a: 1 });
    };
    const out = new Map();
    for (const el of document.querySelectorAll(`${root} *`)) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const fg = parse(cs.color);
      if (!fg) continue;
      const bg = bgOf(el);
      const text = over(fg, bg);
      const l1 = lum(text), l2 = lum(bg);
      const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      const size = parseFloat(cs.fontSize);
      const need = floor || (size >= 18.66 || (size >= 14 && Number(cs.fontWeight) >= 700) ? 3 : 4.5);
      if (ratio >= need) continue;
      const sample = el.textContent.trim().replace(/\s+/g, ' ').slice(0, 40);
      if (!out.has(sample)) out.set(sample, { text: sample, ratio: Math.round(ratio * 100) / 100, size, color: cs.color, bg: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})` });
    }
    return [...out.values()].sort((a, b) => a.ratio - b.ratio);
  }, { root: selector, floor });
}

/** Each user bubble: its width, its row's width, the transcript's width and the width its text needs on one line. */
export function bubbleMetrics(d) {
  return d.page.evaluate(() => [...document.querySelectorAll('[data-cv-chat-user]')].map((p) => {
    const probe = p.cloneNode(true);
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;max-width:none;width:auto';
    p.parentElement.appendChild(probe);
    const oneLine = Math.round(probe.getBoundingClientRect().width);
    probe.remove();
    const transcript = p.closest('[data-cv-chat-transcript]');
    return {
      text: p.innerText.slice(0, 30),
      bubble: Math.round(p.getBoundingClientRect().width),
      row: Math.round(p.parentElement.getBoundingClientRect().width),
      transcript: Math.round(transcript?.getBoundingClientRect().width ?? 0),
      oneLine,
      lines: Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight)),
    };
  }));
}
