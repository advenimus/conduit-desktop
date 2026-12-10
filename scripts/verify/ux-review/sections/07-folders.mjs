import { shot } from '../shotlib.mjs';
import { chooseMenuItem } from '../tools.mjs';
import { openMenu, closeMenus } from '../../lib/restyle-flows.mjs';
import { rightClick } from '../../lib/restyle-data.mjs';
import { clickSelector, waitForText, bodyText, sleep, pressKey, typeInto } from '../../lib/ui.mjs';

export default async (h) => {
  const { d } = h;
  const out = {};
  await clickSelector(d, '[data-sidebar-panel] button[title^="New Folder"]');
  await waitForText(d, 'Folder Name');
  await shot(h, 'folder-new-dialog');
  out.dialogText = await d.page.evaluate(() => document.querySelector('[data-dialog-content]')?.innerText);
  const input = await d.page.$('[data-dialog-content] input');
  await input.fill('Archive');
  await shot(h, 'folder-new-dialog-filled');
  await d.page.evaluate(() => [...document.querySelectorAll('[data-dialog-content] button')].find((b) => /create|save|ok/i.test(b.innerText))?.click());
  await sleep(800);
  await shot(h, 'folder-created');
  out.afterCreate = (await d.page.evaluate(() => document.querySelector('[data-sidebar-panel]').innerText)).slice(0, 400);
  await openMenu(d, () => rightClick(d, '[data-sidebar-panel]', 'Archive', { x: 1230 }));
  await chooseMenuItem(d, 'Rename');
  await sleep(500);
  await shot(h, 'folder-rename');
  out.afterRename = await d.page.evaluate(() => ({ dialog: document.querySelector('[data-dialog-content]')?.innerText ?? null, focus: document.activeElement?.tagName + ':' + (document.activeElement?.value ?? '') }));
  return out;
};
