import { shot } from '../shotlib.mjs';
import { sleep } from '../../lib/ui.mjs';

export default async (h) => {
  const { d } = h;
  const out = {};
  await d.page.evaluate(() => document.activeElement?.blur?.());
  await sleep(300);
  out.layout = await d.page.evaluate(() => {
    const panel = document.querySelector('[data-sidebar-panel]').getBoundingClientRect();
    const tree = document.querySelector('[data-cv-sidebar-tree]');
    const sections = [...document.querySelectorAll('[data-cv-vault-section]')].map((s) => {
      const lock = s.querySelector('[data-cv-vault-lock], [data-cv-vault-unlock]')?.getBoundingClientRect();
      const badge = [...s.querySelectorAll('[data-cv-vault-head] span')].find((x) => x.textContent.trim() === 'Team')?.getBoundingClientRect();
      const settings = s.querySelector('[data-cv-vault-settings]')?.getBoundingClientRect();
      return { name: s.getAttribute('data-cv-vault-name'), state: s.getAttribute('data-cv-vault-state'), lockRight: lock ? Math.round(lock.right) : null, teamBadgeRight: badge ? Math.round(badge.right) : null, settingsRight: settings ? Math.round(settings.right) : null };
    });
    return { panelRight: Math.round(panel.right), scrollW: tree.scrollWidth, clientW: tree.clientWidth, sections };
  });
  out.titles = await d.page.evaluate(() => ({
    newEntry: document.querySelector('[data-sidebar-panel] button[aria-label="New entry"]')?.title,
    newFolder: document.querySelector('[data-sidebar-panel] button[aria-label="New folder"]')?.title,
    footer: [...document.querySelectorAll('[data-cv-sidebar-footer] [title], [data-cv-sidebar-footer] [aria-label]')].map((e) => e.title || e.getAttribute('aria-label')).slice(0, 12),
    footerText: document.querySelector('[data-cv-sidebar-footer]').innerText.split('\n')[0],
    teamBar: !!document.querySelector('[data-sidebar-panel] .h-section.bg-team'),
  }));
  await shot(h, 'after-v01-v04-v08-two-vaults');
  await d.page.evaluate(() => document.querySelector('[data-sidebar-panel] button[title="Open or create a vault"]').click());
  await sleep(800);
  out.menu = await d.page.evaluate(() => [...document.querySelectorAll('[role=menu] [role=menuitem]')].map((m) => m.innerText.replace(/\s+/g, ' ').trim()));
  out.menuFocus = await d.page.evaluate(() => document.activeElement?.getAttribute('role') + ':' + (document.activeElement?.innerText ?? '').slice(0, 20));
  await shot(h, 'after-v07-vault-menu');
  await d.page.keyboard.press('ArrowDown');
  await sleep(200);
  out.afterArrow = await d.page.evaluate(() => (document.activeElement?.innerText ?? '').slice(0, 30));
  await d.page.keyboard.press('Escape');
  await sleep(600);
  out.menuAfterEscape = await d.page.evaluate(() => !!document.querySelector('[role=menu]'));
  out.focusAfterEscape = await d.page.evaluate(() => document.activeElement?.getAttribute('title'));
  return out;
};
