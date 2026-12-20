// What the film's scenes share: a pointer that travels like a hand and logs each click with its place in
// image pixels, typing at a person's pace, stills, and the chat's selectors.

import path from 'node:path';

export const CHAT = '[data-cv-chat]';
export const CARD = `${CHAT} [data-cv-chat-question]`;
export const SESSION_CARD = `${CHAT} [data-cv-session-card]`;

let pointer = { x: 1100, y: 700 };

/** Moves the page's pointer to (x, y) in CSS px over ~`ms`, so hover states show as a hand would make them. */
export async function moveTo(d, x, y, ms = 450) {
  const steps = Math.max(6, Math.round(ms / 16));
  const from = pointer;
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    await d.page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
    await new Promise((r) => setTimeout(r, ms / steps));
  }
  pointer = { x, y };
}

/** Clicks the middle of `locator` after a hand-paced move; returns the click point in image pixels. */
export async function click(t, locator, { rec, label, settle = 250, scale = t.SCALE } = {}) {
  const box = await locator.boundingBox({ timeout: 20_000 });
  if (!box) throw new Error(`film: no box for ${label ?? String(locator)}`);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await moveTo(t.d, x, y);
  await new Promise((r) => setTimeout(r, settle));
  await t.d.page.mouse.down();
  await new Promise((r) => setTimeout(r, 70));
  await t.d.page.mouse.up();
  const at = { x: Math.round(x * scale), y: Math.round(y * scale), box: { x: Math.round(box.x * scale), y: Math.round(box.y * scale), w: Math.round(box.width * scale), h: Math.round(box.height * scale) } };
  if (rec && label) rec.mark(label, { click: at });
  return at;
}

/** Types like a person: a steady pace with small pauses after words and punctuation. */
export async function typeLikeAPerson(d, text) {
  for (const ch of text) {
    await d.page.keyboard.type(ch);
    const pause = ch === ' ' ? 75 : /[.,!?]/.test(ch) ? 160 : 38 + ((ch.charCodeAt(0) * 7) % 30);
    await new Promise((r) => setTimeout(r, pause));
  }
}

export async function still(t, name, outDir) {
  const file = path.join(outDir, `${name}.png`);
  await t.d.page.screenshot({ path: file, scale: 'device' });
  return file;
}

/** The box of `locator` in image pixels. */
export async function boxOf(t, locator) {
  const b = await locator.boundingBox({ timeout: 20_000 });
  return b ? { x: Math.round(b.x * t.SCALE), y: Math.round(b.y * t.SCALE), w: Math.round(b.width * t.SCALE), h: Math.round(b.height * t.SCALE) } : null;
}

export const waitForCount = (t, selector, n, timeoutMs = 60_000) =>
  t.waitFor(async () => (await t.d.page.locator(selector).count()) >= n, { timeoutMs, label: `${n} x ${selector}` });

/** The newest waiting question's Allow once button. */
export const allowOnce = (t) => t.d.page.locator(CARD).last().getByRole('button', { name: 'Allow once' });

/** Rests the pointer just outside the window, so nothing in the app shows a hover state between clicks. */
export const rest = (d, ms = 400) => moveTo(d, -30, 450, ms);
