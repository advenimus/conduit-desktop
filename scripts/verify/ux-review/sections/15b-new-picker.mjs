import { shot } from '../shotlib.mjs';
import { dispatchDocumentEvent, sleep } from '../../lib/ui.mjs';
import { clickInTopDialog, waitForDialogs } from '../../lib/restyle-data.mjs';
export default async (h) => {
  const { d } = h;
  await dispatchDocumentEvent(d, 'conduit:new-entry');
  await sleep(800);
  await shot(h, 'new-entry-picker');
  await clickInTopDialog(d, 'Password');
  await sleep(600);
  await clickInTopDialog(d, 'Credentials');
  await sleep(300);
  await clickInTopDialog(d, 'Enter Secret Key').catch(() => {});
  await sleep(500);
  await shot(h, 'new-login-totp');
  await clickInTopDialog(d, 'Cancel');
  await waitForDialogs(d, 0);
};
