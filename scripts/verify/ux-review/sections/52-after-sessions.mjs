import { shot } from '../shotlib.mjs';
import { sleep } from '../../lib/ui.mjs';

export default async (h) => {
  const { d } = h;
  const out = {};
  out.tabs = await d.page.evaluate(() => [...document.querySelectorAll('[data-tabbar] [data-cv-tab]')].map((t) => ({ id: t.dataset.cvTab.slice(0, 10), label: t.querySelector('.cv-tab-label')?.textContent, labelW: Math.round(t.querySelector('.cv-tab-label')?.getBoundingClientRect().width ?? 0), w: Math.round(t.getBoundingClientRect().width), state: t.querySelector('[data-cv-state]')?.getAttribute('data-cv-state'), stateTitle: t.querySelector('[data-cv-state]')?.title })));
  await shot(h, 'after-v05-tab-strip');
  out.openSessions = await d.page.evaluate(() => [...document.querySelectorAll('[data-cv-open-session]')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()));
  await shot(h, 'after-v06-open-sessions-names');
  await d.page.evaluate(() => [...document.querySelectorAll('[data-tabbar] [data-cv-tab]')].find((t) => t.querySelector('.cv-tab-label')?.textContent === 'Intranet Status')?.click());
  await sleep(1500);
  out.bar = await d.page.evaluate(() => document.querySelector('[data-cv-manual-session-bar]')?.innerText.replace(/\s+/g, ' ') ?? null);
  await shot(h, 'after-v06-web-session-bar');
  return out;
};
