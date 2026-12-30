import { sleep } from '../lib/ui.mjs';
import { menuPage } from '../lib/inventory.mjs';
import { closeMenus } from '../lib/restyle-flows.mjs';

/** Moves to and clicks the popup menu item `label` with the mouse. */
export async function pickMenuItem(d, label) {
  const page = menuPage(d);
  if (!page) throw new Error('no popup menu open');
  const box = await page.evaluate((text) => {
    const el = [...document.querySelectorAll('[role=menuitem]')].find((e) => (e.querySelector('.l') ?? e).textContent.trim() === text);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, label);
  if (!box) throw new Error(`no menu item "${label}"`);
  await page.mouse.move(box.x, box.y, { steps: 3 });
  await sleep(150);
  await page.mouse.down();
  await sleep(60);
  await page.mouse.up();
  await sleep(600);
}

export { closeMenus };
