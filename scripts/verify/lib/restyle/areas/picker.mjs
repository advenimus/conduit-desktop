// The login picker, a small window of its own that a global shortcut opens.

import { area } from '../area.mjs';
import { openAcme } from '../stage.mjs';
import { openPicker, closePicker } from '../../restyle-flows.mjs';
import { devOrigin, windowRole } from '../../window-capture.mjs';
import { waitFor } from '../../ui.mjs';
import { lockVault } from '../../flows.mjs';

const pageOf = (d) => d.app.windows().find((p) => windowRole(p.url(), devOrigin(d)) === 'picker');
const seen = (d, text) => waitFor(() => pageOf(d)?.evaluate((t) => document.body.innerText.includes(t), text), { timeoutMs: 10_000, intervalMs: 60, label: `${d.name}: the picker shows "${text}"` });

export default area({
  id: 'picker',
  title: 'The login picker: logins, one login, a search with no match, locked',
  device: 'rpic',
  async run(s) {
    const { d } = s;
    await openAcme(d);
    await s.part('logins', async () => {
      await openPicker(d);
      await seen(d, 'Domain Admin');
      await s.windowShot('picker', 'picker');
      await pageOf(d).evaluate(() => [...document.querySelectorAll('button')].find((b) => b.innerText.includes('Domain Admin')).click());
      await seen(d, 'svc-admin');
      await s.windowShot('picker-login', 'picker');
      await pageOf(d).keyboard.press('Escape');
      await seen(d, 'Postgres admin');
      await pageOf(d).locator('input').first().focus();
      await pageOf(d).keyboard.type('zzz');
      await waitFor(() => pageOf(d).evaluate(() => !document.body.innerText.includes('Domain Admin')), { timeoutMs: 5_000, intervalMs: 50, label: 'the search leaves nothing' });
      await s.windowShot('picker-no-match', 'picker');
      await closePicker(d);
    });
    await s.part('locked', async () => {
      await lockVault(d);
      await openPicker(d);
      await seen(d, 'Unlock');
      await s.windowShot('picker-locked', 'picker');
      await closePicker(d);
    });
  },
});
