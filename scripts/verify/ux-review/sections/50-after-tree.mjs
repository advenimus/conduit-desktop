import { shot } from '../shotlib.mjs';
import { expandAll } from '../helpers.mjs';
import { sleep } from '../../lib/ui.mjs';

const focusInfo = (d) => d.page.evaluate(() => {
  const e = document.activeElement;
  if (!e) return null;
  return { role: e.getAttribute('role'), label: (e.getAttribute('aria-label') || e.title || e.innerText || '').slice(0, 40), level: e.getAttribute('aria-level'), expanded: e.getAttribute('aria-expanded'), tab: e.tabIndex };
});

export default async (h) => {
  const { d } = h;
  const out = {};
  await expandAll(d);
  await sleep(500);
  out.panel = await d.page.evaluate(() => {
    const tree = document.querySelector('[data-cv-sidebar-tree]');
    const panel = document.querySelector('[data-sidebar-panel]').getBoundingClientRect();
    const head = document.querySelector('[data-cv-vault-head]');
    const lock = document.querySelector('[data-cv-vault-lock]')?.getBoundingClientRect();
    const trust = document.querySelector('[data-cv-vault-trust] button')?.getBoundingClientRect();
    return { scrollW: tree.scrollWidth, clientW: tree.clientWidth, overflowX: getComputedStyle(tree).overflowX, panelRight: Math.round(panel.right), lockRight: lock ? Math.round(lock.right) : null, trustRight: trust ? Math.round(trust.right) : null, headHeight: head?.getBoundingClientRect().height };
  });
  await shot(h, 'after-v01-tree-long-names');
  await d.page.evaluate(() => document.querySelector('[data-sidebar-panel] input[aria-label="Search all open vaults"]').focus());
  const tabs = [];
  for (let i = 0; i < 12; i++) {
    await d.page.keyboard.press('Tab');
    await sleep(80);
    const f = await focusInfo(d);
    tabs.push(f);
    if (f?.role === 'treeitem') break;
  }
  out.tabs = tabs;
  const keys = ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowLeft'];
  out.keys = [];
  for (const k of keys) { await d.page.keyboard.press(k); await sleep(120); out.keys.push([k, await focusInfo(d)]); }
  await shot(h, 'after-v02-keyboard-focus');
  await d.page.keyboard.press('F2');
  await sleep(500);
  out.rename = await d.page.evaluate(() => ({ active: document.activeElement?.tagName, value: document.activeElement?.value ?? null, row: document.activeElement?.closest('[role=treeitem]')?.innerText?.slice(0, 40) ?? null }));
  await shot(h, 'after-v22-inline-rename');
  await d.page.keyboard.press('Escape');
  await sleep(400);
  out.afterEscape = await focusInfo(d);
  return out;
};
