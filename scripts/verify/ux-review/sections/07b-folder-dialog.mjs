import { shot } from '../shotlib.mjs';
import { clickSelector, waitForText, sleep } from '../../lib/ui.mjs';
import { clickInTopDialog, waitForDialogs } from '../../lib/restyle-data.mjs';
export default async (h) => {
  const { d } = h;
  await clickSelector(d, '[data-sidebar-panel] button[title^="New Folder"]');
  await waitForText(d, 'Folder Name');
  await shot(h, 'folder-new-dialog');
  await clickInTopDialog(d, 'Cancel');
  await waitForDialogs(d, 0);
};
