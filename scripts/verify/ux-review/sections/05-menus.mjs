import { shot } from '../shotlib.mjs';
import { panelX } from '../px.mjs';
import { openMenu, closeMenus, hoverMenuItem } from '../../lib/restyle-flows.mjs';
import { rightClick } from '../../lib/restyle-data.mjs';

export default async (h) => {
  const { d } = h;
  const out = {};
  const menu = async (name, scope, text, x = null, sub) => {
    out[name] = await openMenu(d, async () => rightClick(d, scope, text, { x: x ?? (await panelX(d)) }));
    if (sub) await hoverMenuItem(d, sub);
    await shot(h, name, { overlays: ['menu'] });
    await closeMenus(d);
  };
  await menu('menu-folder', '[data-sidebar-panel]', 'Production');
  await menu('menu-entry-ssh', '[data-sidebar-panel]', 'web-01');
  await menu('menu-entry-ssh-openwith', '[data-sidebar-panel]', 'web-01', null, 'Open with');
  await menu('menu-credential', '[data-sidebar-panel]', 'Domain Admin');
  try { await menu('menu-vault-header', '[data-sidebar-panel]', 'Northwind Infrastructure', null); } catch (e) { out.vaultHeaderErr = String(e.message).slice(0,200); }
  return out;
};
