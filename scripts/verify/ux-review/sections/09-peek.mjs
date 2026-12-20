import { shot } from '../shotlib.mjs';
export default async (h) => {
  await shot(h, 'peek');
  return h.d.page.evaluate(() => ({ dialog: document.querySelector('[data-dialog-content]')?.innerText ?? null, panel: document.querySelector('[data-sidebar-panel]').innerText.slice(0, 500) }));
};
