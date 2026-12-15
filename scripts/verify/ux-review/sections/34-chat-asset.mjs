import { shot } from '../shotlib.mjs';
import { panelX } from '../px.mjs';
import { pickMenuItem } from '../tools2.mjs';
import { openMenu, closeMenus } from '../../lib/restyle-flows.mjs';
import { rightClick } from '../../lib/restyle-data.mjs';
import { sleep } from '../../lib/ui.mjs';
const pick = (d, l) => pickMenuItem(d, l).catch((e) => { if (!/closed/.test(e.message)) throw e; });
export default async (h) => {
  const { d } = h;
  const out = {};
  await closeMenus(d);
  await sleep(300);
  await openMenu(d, async () => rightClick(d, '[data-sidebar-panel]', 'web-01', { x: await panelX(d) }));
  await pick(d, 'Start a chat about this entry');
  await sleep(2500);
  await shot(h, 'chat-about-asset');
  out.text = await d.page.evaluate(() => document.body.innerText.slice(0, 1500));
  return out;
};
