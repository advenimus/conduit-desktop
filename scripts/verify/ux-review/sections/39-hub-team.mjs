import { shot } from '../shotlib.mjs';
import { sleep } from '../../lib/ui.mjs';
export default async (h) => {
  const { d, ctx } = h;
  const out = {};
  await d.page.evaluate(() => document.querySelector('[data-cv-vault-section][data-cv-vault-name="Northwind Shared Operations"] [data-cv-vault-lock]')?.click());
  await sleep(2500);
  out.screen = await ctx.flows.currentScreen(d);
  out.dialog = await d.page.evaluate(() => document.querySelector('[data-dialog-content]')?.innerText ?? null);
  await shot(h, 'hub-with-team-vault');
  out.text = await d.page.evaluate(() => document.body.innerText.slice(0, 900));
  return out;
};
