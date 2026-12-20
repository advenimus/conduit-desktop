import { shot } from '../shotlib.mjs';
import { sleep } from '../../lib/ui.mjs';
export default async (h) => {
  const { d } = h;
  await d.page.evaluate(() => [...document.querySelectorAll('[data-dialog-content] button')].find((b) => b.innerText.trim() === 'Done')?.click());
  await sleep(500);
  const m = await d.page.evaluate(() => { const s = document.querySelector('[data-sidebar-panel] .overflow-x-auto'); s.scrollLeft = 9999; return { sl: s.scrollLeft, sw: s.scrollWidth, cw: s.clientWidth }; });
  await sleep(300);
  await shot(h, 'two-vaults-panel-scrolled-right');
  await d.page.evaluate(() => { const s = document.querySelector('[data-sidebar-panel] .overflow-x-auto'); s.scrollLeft = 0; });
  return m;
};
