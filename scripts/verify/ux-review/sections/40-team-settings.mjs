import { shot } from '../shotlib.mjs';
import { openTeamVaultInUi } from '../../lib/team-flows.mjs';
import { openSettings, cancelSettings } from '../../lib/settings-flows.mjs';
import { sleep } from '../../lib/ui.mjs';
export default async (h) => {
  const { d } = h;
  const out = {};
  await openTeamVaultInUi(d, h.teamVault);
  await sleep(1500);
  await openSettings(d, 'team');
  await sleep(1500);
  out.text = await d.page.evaluate(() => document.querySelector('[data-cv-settings]').innerText.slice(0, 2200));
  await shot(h, 'settings-team');
  await d.page.evaluate(() => { const c = document.querySelector('[data-cv-settings] [class*=overflow-y-auto]'); if (c) c.scrollTop = 99999; });
  await sleep(300);
  await shot(h, 'settings-team-bottom');
  await cancelSettings(d);
  return out;
};
