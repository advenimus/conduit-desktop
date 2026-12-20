import { shot } from '../shotlib.mjs';
import { VAULT_PASSWORD } from '../../lib/restyle-data.mjs';
import { sleep } from '../../lib/ui.mjs';
const panelText = (d) => d.page.evaluate(() => document.querySelector('[data-sidebar-panel]').innerText.slice(0, 300));
export default async (h) => {
  const { d } = h;
  const out = {};
  // deny the waiting question so the chat settles
  await d.page.evaluate(() => [...document.querySelectorAll('[data-cv-chat-question] button')].find((b) => b.innerText.trim() === 'Deny')?.click());
  await sleep(1500);
  // grant trust on the personal vault
  await d.page.evaluate(() => document.querySelector('[data-cv-vault-section][data-cv-vault-name="Northwind Infrastructure"] [data-cv-vault-trust="untrusted"] button').click());
  await sleep(700);
  const input = await d.page.$('[data-dialog-content] input');
  await input.fill(VAULT_PASSWORD);
  await d.page.evaluate(() => [...document.querySelectorAll('[data-dialog-content] button')].find((b) => /Trust this vault/.test(b.innerText))?.click());
  await sleep(2500);
  out.trusted = await d.page.evaluate(() => !!document.querySelector('[data-cv-vault-trust="trusted"]'));
  // remove trust with one click
  await d.page.evaluate(() => document.querySelector('[data-cv-vault-trust="trusted"] button').click());
  await sleep(900);
  await shot(h, 'trust-removed-toast');
  out.afterRemove = await d.page.evaluate(() => !!document.querySelector('[data-cv-vault-trust="trusted"]'));
  // lock the team vault from its section
  await d.page.evaluate(() => document.querySelector('[data-cv-vault-section][data-cv-vault-name="Northwind Shared Operations"] [data-cv-vault-lock]').click());
  await sleep(2500);
  out.panel = await panelText(d);
  await d.page.evaluate(() => { const s = document.querySelector('[data-sidebar-panel] .overflow-x-auto'); if (s) s.scrollLeft = 0; });
  await shot(h, 'team-vault-locked');
  return out;
};
