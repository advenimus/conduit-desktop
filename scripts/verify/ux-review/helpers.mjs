import { sleep } from '../lib/ui.mjs';

/** Clicks every closed folder twistie in the panel, repeatedly, until none is left. */
export async function expandAll(d) {
  for (let i = 0; i < 6; i++) {
    const n = await d.page.evaluate(() => {
      const closed = [...document.querySelectorAll('[data-sidebar-panel] [data-cv-tree-twistie]')].filter((t) => t.getAttribute('aria-label') === 'Expand');
      closed.forEach((t) => t.click());
      return closed.length;
    });
    await sleep(250);
    if (n === 0) break;
  }
}

export const panelText = (d) => d.page.evaluate(() => document.querySelector('[data-sidebar-panel]')?.innerText ?? '');

