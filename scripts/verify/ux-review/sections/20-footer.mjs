import { shot } from '../shotlib.mjs';
import { sleep } from '../../lib/ui.mjs';
const dlg = (d) => d.page.evaluate(() => document.querySelector('[data-dialog-content]')?.innerText?.slice(0, 600) ?? document.querySelector('[role=dialog]')?.innerText?.slice(0, 600) ?? null);
export default async (h) => {
  const { d } = h;
  const out = {};
  out.footer = await d.page.evaluate(() => { const f = document.querySelector('[data-sidebar-panel]'); return [...f.querySelectorAll('button, [title]')].filter((b) => b.getClientRects().length).slice(-12).map((b) => ({ t: b.title, a: b.getAttribute('aria-label') })); });
  await shot(h, 'panel-trusted');
  // sync indicator
  await d.page.evaluate(() => document.querySelector('[data-sidebar-panel] [aria-label^="Sync"]')?.click());
  await sleep(900);
  out.sync = await dlg(d);
  await shot(h, 'footer-sync-click');
  await d.page.keyboard.press('Escape');
  await sleep(400);
  return out;
};
