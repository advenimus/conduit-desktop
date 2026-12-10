import { sleep } from '../../lib/ui.mjs';
const dialog = (d) => d.page.evaluate(() => document.querySelector('[data-dialog-content]')?.innerText?.slice(0, 40) ?? null);
export default async (h) => {
  const { d } = h;
  const out = {};
  out.before = await dialog(d);
  await d.page.keyboard.press('Escape');
  await sleep(500);
  out.afterRealEscape = await dialog(d);
  out.rowHtml = await d.page.evaluate(() => {
    const el = [...document.querySelectorAll('[data-sidebar-panel] *')].find((e) => e.innerText?.startsWith('Archive 2025') && e.children.length < 6 && e.innerText.length < 40);
    return el ? { html: el.outerHTML.slice(0, 700), text: el.innerText } : null;
  });
  out.scroll = await d.page.evaluate(() => { const s = document.querySelector('[data-sidebar-panel] .overflow-x-auto'); return s ? s.scrollLeft : null; });
  return out;
};
