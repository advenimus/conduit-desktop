import { shot } from '../shotlib.mjs';
import { dispatchDocumentEvent, sleep } from '../../lib/ui.mjs';

export default async (h) => {
  const { d } = h;
  await dispatchDocumentEvent(d, 'conduit:home');
  await sleep(1500);
  const out = await d.page.evaluate(() => ({
    heading: document.querySelector('h1 + p')?.innerText ?? null,
    tiles: [...document.querySelectorAll('[data-cv-type-tiles] > span')].map((t) => t.innerText.replace(/\s+/g, ' ')),
    footer: document.querySelector('[data-cv-sidebar-footer]')?.innerText.split('\n')[0] ?? null,
  }));
  await shot(h, 'after-v10-home-counts');
  return out;
};
