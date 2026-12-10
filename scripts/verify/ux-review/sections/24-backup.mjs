import { shot } from '../shotlib.mjs';
import { openSettings, cancelSettings } from '../../lib/settings-flows.mjs';
import { sleep } from '../../lib/ui.mjs';
export default async (h) => {
  const { d } = h;
  const out = {};
  await openSettings(d, 'backup');
  await sleep(1200);
  out.text = await d.page.evaluate(() => document.querySelector('[data-cv-settings]').innerText.slice(0, 1800));
  await shot(h, 'settings-backup');
  await d.page.evaluate(() => { const c = document.querySelector('[data-cv-settings] [class*=overflow-y-auto]'); if (c) c.scrollTop = 99999; });
  await sleep(400);
  await shot(h, 'settings-backup-bottom');
  await cancelSettings(d);
  return out;
};
