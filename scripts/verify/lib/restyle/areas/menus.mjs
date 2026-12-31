// Right-click menus and the other popup menus. They are windows of their own, drawn by the main process.

import { area } from '../area.mjs';
import { ADDRESS, SHELLS } from '../data.mjs';
import { openAcme, openFolders } from '../stage.mjs';
import { HOME, openSsh, openSubmenu, openTab, pressCss, see } from '../steps.mjs';
import { rightClick, withStores } from '../../restyle-data.mjs';

const TREE = '[data-sidebar-panel]';
const row = (d, name) => () => rightClick(d, TREE, name);

/** A right click on the tree's empty space, under the last row. */
const blank = (d) => () => d.page.evaluate(() => {
  const r = document.querySelector('[data-cv-sidebar-tree]').getBoundingClientRect();
  document.querySelector('[data-cv-sidebar-tree]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + 60, clientY: r.bottom - 80 }));
});

const selectRows = (d, ids) => withStores(d, (list, s) => {
  s.entry.getState().setSelectedEntry(list[0]);
  for (const id of list.slice(1)) s.entry.getState().toggleSelectedEntry(id);
  return true;
}, ids, { label: 'select rows' });

export default area({
  id: 'menus',
  title: 'Popup menus: tabs, entries, folders, vaults, New entry, New tab, and the application menu',
  device: 'rmen',
  async run(s) {
    const { d } = s;
    const { ids, folders } = await openAcme(d);
    await openFolders(d, [folders.Production]);
    await openSsh(s.ctx, d, ids.web, SHELLS.web, ADDRESS.web);
    await openTab(d, HOME);
    await see(d, 'Favorites');
    await s.part('entry', async () => {
      await s.menu('menu-entry', row(d, 'api-01'), {
        then: async () => {
          await openSubmenu(d, 'Open with');
          await s.menuShot('menu-entry-open-with');
          await openSubmenu(d, 'New in this folder');
          await s.menuShot('menu-entry-new-here');
        },
      });
    });
    await s.part('other entries', async () => {
      await s.menu('menu-entry-web', row(d, 'Grafana'));
      await s.menu('menu-entry-login', row(d, 'Domain Admin'));
      await s.menu('menu-entry-document', row(d, 'Runbook'));
    });
    await s.part('folder', () => s.menu('menu-folder', row(d, 'Production')));
    await s.part('several rows', async () => {
      await selectRows(d, [ids.api, ids.lb]);
      await s.menu('menu-several', row(d, 'api-01'));
      await selectRows(d, [ids.api]);
    });
    await s.part('blank', () => s.menu('menu-tree-blank', blank(d)));
    await s.part('vault', () => s.menu('menu-vault', () => rightClick(d, '[data-cv-vault-head]', 'Acme Infrastructure')));
    await s.part('new entry', () => s.menu('menu-new-entry', () => pressCss(d, `${TREE} button[aria-label="New entry"]`)));
    await s.part('new tab', () => s.menu('menu-new-tab', () => pressCss(d, '[data-tabbar] [data-cv-new-tab]')));
    await s.part('tab', () => s.menu('menu-tab', () => rightClick(d, '[data-tabbar]', 'web-01')));
    await s.part('application menu', () => s.appMenu('menu-application'));
  },
});
