import { shot } from '../shotlib.mjs';
import { dispatchDocumentEvent, sleep } from '../../lib/ui.mjs';
import { clickInTopDialog, waitForDialogs } from '../../lib/restyle-data.mjs';
export default async (h) => {
  const { d, ids } = h;
  const plan = [['ssh', ids.db, ['Credentials']], ['rdp', ids.dc, ['Security']], ['login', ids.longLogin, []], ['long-ssh', ids.longName, []]];
  for (const [name, id, tabs] of plan) {
    await dispatchDocumentEvent(d, 'conduit:edit-entry', id);
    await sleep(900);
    await shot(h, `editor-${name}`);
    for (const t of tabs) { await clickInTopDialog(d, t).catch(() => {}); await sleep(350); await shot(h, `editor-${name}-${t.toLowerCase()}`); }
    await clickInTopDialog(d, 'Cancel').catch(() => d.page.keyboard.press('Escape'));
    await sleep(400);
    await waitForDialogs(d, 0).catch(() => {});
  }
};
