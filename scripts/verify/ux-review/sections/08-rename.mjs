import { shot } from '../shotlib.mjs';
import { pickMenuItem } from '../tools2.mjs';
import { openMenu, closeMenus } from '../../lib/restyle-flows.mjs';
import { rightClick } from '../../lib/restyle-data.mjs';
import { sleep } from '../../lib/ui.mjs';

export default async (h) => {
  const { d } = h;
  const out = {};
  await closeMenus(d);
  await openMenu(d, () => rightClick(d, '[data-sidebar-panel]', 'Archive', { x: 1230 }));
  await pickMenuItem(d, 'Rename').catch((e) => { if (!/closed/.test(e.message)) throw e; });
  await sleep(600);
  await shot(h, 'folder-rename');
  out.after = await d.page.evaluate(() => ({ dialog: document.querySelector('[data-dialog-content]')?.innerText ?? null, active: document.activeElement?.tagName + ':' + (document.activeElement?.value ?? '') }));
  return out;
};
