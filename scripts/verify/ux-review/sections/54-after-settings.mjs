import { shot } from '../shotlib.mjs';
import { openSettings, cancelSettings } from '../../lib/settings-flows.mjs';
import { sleep } from '../../lib/ui.mjs';

export default async (h) => {
  const { d } = h;
  const out = {};
  for (const tab of ['sync', 'backup']) {
    await openSettings(d, tab);
    await sleep(1000);
    out[tab] = await d.page.evaluate(() => ({ text: document.querySelector('[data-cv-settings]').innerText.slice(0, 700), footer: [...document.querySelectorAll('[data-cv-settings] [data-cv-dialog-footer] button')].map((b) => b.innerText.trim()) }));
    await shot(h, `after-v13-settings-${tab}`);
    await cancelSettings(d);
  }
  return out;
};
