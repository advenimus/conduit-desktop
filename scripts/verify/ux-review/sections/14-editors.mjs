import { shot } from '../shotlib.mjs';
import { dispatchDocumentEvent, sleep } from '../../lib/ui.mjs';
import { clickInTopDialog, waitForDialogs } from '../../lib/restyle-data.mjs';

const tabsOf = (d) => d.page.evaluate(() => {
  const dlg = document.querySelector('[data-dialog-content]');
  if (!dlg) return null;
  return { title: dlg.querySelector('h2, [id]')?.innerText, tabs: [...dlg.querySelectorAll('[role=tab], nav button')].map((b) => b.innerText.trim()).filter(Boolean), size: dlg.getBoundingClientRect().toJSON() };
});

export default async (h) => {
  const { d, ids } = h;
  const out = {};
  const list = [['login', ids.admin], ['ssh', ids.db], ['rdp', ids.dc], ['vnc', ids.mac], ['web', ids.site], ['document', ids.runbook], ['long-login', ids.longLogin], ['long-ssh', ids.longName]];
  for (const [name, id] of list) {
    await dispatchDocumentEvent(d, 'conduit:edit-entry', id);
    await sleep(900);
    out[name] = await tabsOf(d);
    await shot(h, `editor-${name}`);
    if (['ssh', 'rdp', 'login'].includes(name) && out[name]?.tabs) {
      for (const t of out[name].tabs.slice(1)) {
        await clickInTopDialog(d, t).catch(() => {});
        await sleep(350);
        await shot(h, `editor-${name}-${t.toLowerCase().replace(/[^a-z]+/g, '-')}`);
      }
    }
    await clickInTopDialog(d, 'Cancel').catch(async () => { await d.page.keyboard.press('Escape'); });
    await sleep(500);
    await waitForDialogs(d, 0).catch(() => {});
  }
  return out;
};
