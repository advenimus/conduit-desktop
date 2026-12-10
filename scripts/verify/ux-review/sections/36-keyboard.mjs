import { shot } from '../shotlib.mjs';
import { sleep } from '../../lib/ui.mjs';
const menuOpen = (d) => d.page.evaluate(() => document.body.innerText.includes('Lock Current Vault'));
const focusInfo = (d) => d.page.evaluate(() => {
  const e = document.activeElement;
  if (!e) return null;
  const cs = getComputedStyle(e);
  const r = e.getBoundingClientRect();
  return { tag: e.tagName, label: (e.getAttribute('aria-label') || e.title || e.innerText || '').slice(0, 40), outline: cs.outlineStyle + ' ' + cs.outlineWidth + ' ' + cs.outlineColor, shadow: cs.boxShadow.slice(0, 60), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
});
export default async (h) => {
  const { d } = h;
  const out = {};
  await d.page.evaluate(() => [...document.querySelectorAll('[data-dialog-content] button')].find((b) => b.innerText.trim() === 'Cancel')?.click());
  await sleep(400);
  // close the stale menu with a real click on empty main area
  await d.page.mouse.click(700, 600);
  await sleep(400);
  out.menuAfterOutsideClick = await menuOpen(d);
  const btn = await d.page.evaluate(() => { const r = document.querySelector('[data-sidebar-panel] button[title="Open or create a vault"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await d.page.mouse.click(btn.x, btn.y);
  await sleep(500);
  out.menuOpenAfterClick = await menuOpen(d);
  await d.page.keyboard.press('Escape');
  await sleep(400);
  out.menuAfterEscape = await menuOpen(d);
  await d.page.keyboard.press('ArrowDown');
  out.focusAfterArrow = await focusInfo(d);
  await d.page.mouse.click(700, 600);
  await sleep(300);
  // Tab order from the Vaults search field
  await d.page.evaluate(() => document.querySelector('[data-sidebar-panel] input[aria-label="Search all open vaults"]').focus());
  const seq = [];
  for (let i = 0; i < 16; i++) { await d.page.keyboard.press('Tab'); await sleep(80); seq.push(await focusInfo(d)); }
  out.tabs = seq;
  await shot(h, 'keyboard-focus');
  return out;
};
