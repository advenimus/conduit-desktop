import { shot } from '../shotlib.mjs';
import { sleep } from '../../lib/ui.mjs';
export default async (h) => {
  const { d } = h;
  const out = {};
  await d.page.evaluate(() => document.querySelector('[data-sidebar-panel] button[title="Open or create a vault"]').click());
  await sleep(800);
  out.menu = await d.page.evaluate(() => document.body.innerText.length && [...document.querySelectorAll('[role=menu], [data-cv-vault-menu]')].map((m) => m.innerText).join('|').slice(0, 800));
  await shot(h, 'vault-menu');
  await d.page.keyboard.press('Escape');
  await sleep(400);
  await d.page.evaluate(() => document.querySelector('[data-sidebar-panel] button[aria-label^="Vault settings"]').click());
  await sleep(1200);
  out.settings = await d.page.evaluate(() => document.querySelector('[data-dialog-content]')?.innerText?.slice(0, 900) ?? null);
  await shot(h, 'team-vault-settings');
  return out;
};
