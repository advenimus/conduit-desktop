import { shot } from '../shotlib.mjs';
import { clickSelector, sleep } from '../../lib/ui.mjs';
import { PASSWORD } from '../fixtures.mjs';
import { VAULT_PASSWORD } from '../../lib/restyle-data.mjs';
const dlg = (d) => d.page.evaluate(() => document.querySelector('[data-dialog-content]')?.innerText ?? null);
export default async (h) => {
  const { d } = h;
  const out = {};
  await d.page.evaluate(() => { const s = document.querySelector('[data-sidebar-panel] .overflow-x-auto'); if (s) s.scrollLeft = 0; });
  await d.page.evaluate(() => document.querySelector('[data-cv-vault-trust="untrusted"] button').click());
  await sleep(800);
  out.dialog = await dlg(d);
  await shot(h, 'trust-dialog');
  // wrong password
  const input = await d.page.$('[data-dialog-content] input[type=password], [data-dialog-content] input');
  await input.fill('wrong-password');
  await d.page.evaluate(() => [...document.querySelectorAll('[data-dialog-content] button')].find((b) => /trust/i.test(b.innerText) && !/cancel/i.test(b.innerText))?.click());
  await sleep(1800);
  out.afterWrong = await dlg(d);
  await shot(h, 'trust-dialog-wrong-password');
  await input.fill(VAULT_PASSWORD);
  await d.page.evaluate(() => [...document.querySelectorAll('[data-dialog-content] button')].find((b) => /trust/i.test(b.innerText) && !/cancel/i.test(b.innerText))?.click());
  await sleep(2500);
  out.afterGrant = await dlg(d);
  await shot(h, 'trust-granted');
  out.badge = await d.page.evaluate(() => document.querySelector('[data-cv-vault-trust="trusted"]')?.innerText ?? null);
  return out;
};
