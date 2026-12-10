import { shot } from '../shotlib.mjs';
import { pickMenuItem } from '../tools2.mjs';
import { openMenu, closeMenus } from '../../lib/restyle-flows.mjs';
import { rightClick } from '../../lib/restyle-data.mjs';
import { sleep, pressKey } from '../../lib/ui.mjs';

const pick = (d, l) => pickMenuItem(d, l).catch((e) => { if (!/closed/.test(e.message)) throw e; });
const dialog = (d) => d.page.evaluate(() => document.querySelector('[data-dialog-content]')?.innerText ?? null);

export default async (h) => {
  const { d } = h;
  const out = {};
  await d.page.keyboard.press('Control+a');
  await d.page.keyboard.type('Archive 2025');
  await d.page.keyboard.press('Enter');
  await sleep(700);
  await shot(h, 'folder-renamed');
  // delete the non-empty folder: confirm text
  await openMenu(d, () => rightClick(d, '[data-sidebar-panel]', 'Production', { x: 1230 }));
  await pick(d, 'Delete');
  await sleep(500);
  out.confirmProduction = await dialog(d);
  await shot(h, 'folder-delete-confirm-nonempty');
  await pressKey(d, 'Escape');
  await sleep(400);
  out.afterEsc = await dialog(d);
  // delete the empty folder
  await openMenu(d, () => rightClick(d, '[data-sidebar-panel]', 'Archive 2025', { x: 1230 }));
  await pick(d, 'Delete');
  await sleep(500);
  out.confirmEmpty = await dialog(d);
  await shot(h, 'folder-delete-confirm-empty');
  return out;
};
