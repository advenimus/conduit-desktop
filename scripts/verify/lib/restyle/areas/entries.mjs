// The page of one entry (its details, history and "Is it up?") and the page of a folder.

import { area } from '../area.mjs';
import { fillHistory } from '../data.mjs';
import { NARROW, WIDE, openAcme, openFolders, sizeWindow } from '../stage.mjs';
import { closeDialog, gone, openPage, press, pressCss, see, seeElement } from '../steps.mjs';
import { invoke, typeInto } from '../../ui.mjs';
import { refreshEntries } from '../../flows.mjs';

const NOTES = '# web-01\n\nFront web server of the shop. Deploys run from **api-01**.\n\n- nginx config in `/etc/nginx/sites-enabled`\n- Certificates renew on the 1st';

export default area({
  id: 'entries',
  title: 'Entry pages by type, password history, and the folder page',
  device: 'rent',
  async run(s) {
    const { d } = s;
    const { ids, folders } = await openAcme(d);
    await fillHistory(d, ids);
    await invoke(d, 'entry_update', { id: ids.web, notes: NOTES, tags: ['ubuntu', 'shop'] });
    await invoke(d, 'entry_update', { id: ids.pg, password: 'Demo-Only-3' });
    await refreshEntries(d);
    await openFolders(d, [folders.Production]);
    const open = async (id, text) => {
      await openPage(d, 'openDashboardForEntry', id);
      await see(d, text, { scope: '[data-content-area]' });
    };
    await s.part('ssh', async () => {
      await open(ids.web, 'Could not connect');
      await s.shot('entry-ssh', { region: 'window' });
      await press(d, 'Check');
      await see(d, 'Check again');
      await s.shot('entry-ssh-checked');
    });
    await s.part('narrow', async () => {
      await sizeWindow(d, NARROW);
      await s.shot('entry-ssh-narrow');
      await sizeWindow(d, WIDE);
    });
    await s.part('other types', async () => {
      await open(ids.dc, 'DC-01');
      await s.shot('entry-rdp');
      await open(ids.grafana, 'Grafana');
      await s.shot('entry-web');
      await open(ids.runbook, 'Patch Tuesday');
      await s.shot('entry-document');
      await open(ids.pg, 'Postgres admin');
      await s.shot('entry-login');
    });
    await s.part('password history', async () => {
      await press(d, 'Password history', { exact: false, scope: '[data-content-area]' });
      await see(d, 'Password history', { scope: '[data-dialog-content]' });
      await s.shot('password-history');
      await closeDialog(d);
    });
    await s.part('folder', async () => {
      await openPage(d, 'openFolderView', folders.Production);
      await seeElement(d, '[data-cv-folder-list]');
      await s.shot('folder', { region: 'window' });
      await press(d, 'Check all');
      await see(d, 'Port closed');
      await gone(d, 'Checking ');
      await s.shot('folder-checked');
      await typeInto(d, 'input[placeholder="Search this folder"]', 'zzz');
      await see(d, 'No entries match your search');
      await s.shot('folder-no-match');
      await typeInto(d, 'input[placeholder="Search this folder"]', '');
      await press(d, 'Open all');
      await seeElement(d, '[data-dialog-content]');
      await s.shot('folder-open-all');
      await closeDialog(d);
    });
    await s.part('empty folder', async () => {
      const empty = await invoke(d, 'folder_create', { name: 'Archive' });
      await refreshEntries(d);
      await seeElement(d, `[data-node-id="${empty.id}"]`);
      await openPage(d, 'openFolderView', empty.id);
      await pressCss(d, `[data-tabbar] [data-cv-tab][data-active]`);
      await see(d, 'Archive', { scope: '[data-content-area]' });
      await s.shot('folder-empty');
    });
  },
});
