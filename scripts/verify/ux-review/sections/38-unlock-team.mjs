import { shot } from '../shotlib.mjs';
import { sleep } from '../../lib/ui.mjs';
export default async (h) => {
  const { d, ctx } = h;
  const out = {};
  await d.page.evaluate(() => document.querySelector('[data-cv-vault-section][data-cv-vault-name="Northwind Shared Operations"] [data-cv-vault-unlock]').click());
  await sleep(3500);
  out.afterUnlock = await d.page.evaluate(() => ({ dialog: document.querySelector('[data-dialog-content]')?.innerText ?? null, panel: document.querySelector('[data-sidebar-panel]').innerText.slice(-200) }));
  await shot(h, 'team-vault-unlocked-again');
  // lock personal then team: hub
  await d.page.evaluate(() => document.querySelector('[data-cv-vault-section][data-cv-vault-name="Northwind Infrastructure"] [data-cv-vault-lock]').click());
  await sleep(2000);
  out.dialog = await d.page.evaluate(() => document.querySelector('[data-dialog-content]')?.innerText ?? null);
  if (out.dialog) { await d.page.evaluate(() => [...document.querySelectorAll('[data-dialog-content] button')].find((b) => /Lock/.test(b.innerText))?.click()); await sleep(1500); }
  out.screen = await ctx.flows.currentScreen(d);
  return out;
};
