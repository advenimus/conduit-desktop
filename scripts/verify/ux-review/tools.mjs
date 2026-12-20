import { sleep } from '../lib/ui.mjs';

/** Clicks the popup menu item labeled `label` (the menu window's own page). */
export async function chooseMenuItem(d, label) {
  const { menuPage } = await import('../lib/inventory.mjs');
  const page = menuPage(d);
  if (!page) throw new Error('no popup menu open');
  const ok = await page.evaluate((text) => {
    const el = [...document.querySelectorAll('[role=menuitem]')].find((e) => (e.querySelector('.l') ?? e).textContent.trim() === text);
    if (!el) return false;
    el.click();
    return true;
  }, label);
  if (!ok) throw new Error(`no menu item "${label}"`);
  await sleep(500);
}

/** Titles and labels of the buttons in the Vaults panel header and footer, for discovery. */
export const panelButtons = (d) => d.page.evaluate(() => [...document.querySelectorAll('[data-sidebar-panel] button')].filter((b) => b.getClientRects().length).map((b) => ({ title: b.title, aria: b.getAttribute('aria-label'), text: (b.innerText || '').trim().slice(0, 30) })));
