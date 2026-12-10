import { sleep } from '../../lib/ui.mjs';
import c from './42-contrast.mjs';
export default async (h) => {
  await h.d.page.evaluate(() => [...document.querySelectorAll('[data-dialog-content] button')].find((b) => b.innerText.trim() === 'Cancel')?.click());
  await sleep(400);
  await h.d.page.evaluate(() => document.querySelector('[data-tabbar] [data-cv-tab="__home__"]')?.click());
  await sleep(700);
  return c(h);
};
