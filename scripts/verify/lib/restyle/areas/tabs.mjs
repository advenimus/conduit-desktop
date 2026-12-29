// The tab strip and the panes under it: one pane, split right and down, many tabs, a document tab.

import { area } from '../area.mjs';
import { ADDRESS, SHELLS } from '../data.mjs';
import { openAcme, openFolders } from '../stage.mjs';
import { emit, openPage, openSsh, openTab, see, until } from '../steps.mjs';
import { openEntry, splitRight, withStores } from '../../restyle-data.mjs';

/** In a page: the first strip's tabs when they do not all fit: they scroll, none is too narrow to name, and the open one is in view. */
function fullStripInPage(least) {
  const tabs = [...document.querySelector('[data-tabbar]').querySelectorAll('[data-cv-tab]')];
  const row = tabs[0].parentElement;
  const [strip, open] = [row.getBoundingClientRect(), tabs.find((t) => t.hasAttribute('data-active')).getBoundingClientRect()];
  const pinned = (t) => t.hasAttribute('data-cv-home-tab') || t.hasAttribute('data-cv-chat-tab');
  const narrow = tabs.filter((t) => !pinned(t) && t.getBoundingClientRect().width < least).length;
  return [
    ...(row.scrollWidth > row.clientWidth ? [] : ['the strip does not scroll']),
    ...(narrow > 0 ? [`${narrow} tabs are under ${least}px`] : []),
    ...(open.left >= strip.left - 0.5 && open.right <= strip.right + 0.5 ? [] : ['the open tab is out of view']),
  ];
}

const TAB_LEAST_WIDTH = 60;

/** Opens the entry pages of `names`, in order: tabs that need no session. The last one is in front. */
const openEntryPages = (d, names) => d.page.evaluate(async (list) => {
  const { useEntryStore } = await import('/src/stores/entryStore.ts');
  const { openDashboardForEntry } = await import('/src/lib/openDashboard.ts');
  for (const name of list) {
    const entry = useEntryStore.getState().entries.find((e) => e.name === name);
    if (!entry) throw new Error(`No entry ${name}`);
    openDashboardForEntry(entry.id);
  }
}, names);

const MANY = ['lb-01', 'api-01', 'web-02', 'FS-01', 'Grafana', 'redis-cache', 'stg-web-01', 'Domain Admin', 'Postgres admin', 'db-02 (replica)'];

export default area({
  id: 'tabs',
  title: 'Tab strip and split panes, many tabs, a document',
  device: 'rtab',
  async run(s) {
    const { d } = s;
    const { ids, folders } = await openAcme(d);
    await openFolders(d, [folders.Production]);
    const web = await openSsh(s.ctx, d, ids.web, SHELLS.web, ADDRESS.web);
    await openPage(d, 'openDashboardForEntry', ids.dc);
    await s.part('document', async () => {
      await openEntry(d, ids.runbook);
      await see(d, 'Patch Tuesday', { scope: '[data-content-area]' });
      await s.shot('tabs-document', { region: 'window' });
    });
    await s.part('many', async () => {
      await openEntryPages(d, MANY);
      await until(d, (name) => document.querySelector('[data-cv-tab][data-active]')?.innerText.includes(name), MANY.at(-1).slice(0, 5), 'the last page is in front');
      const wrong = await d.page.evaluate(fullStripInPage, TAB_LEAST_WIDTH);
      s.rule('tabs-many', wrong.length === 0, wrong.join('; '));
      await s.shot('tabs-many', { region: 'tabs' });
      await withStores(d, async (names, st) => {
        for (const x of st.session.getState().sessions.filter((x) => x.type === 'dashboard' && names.includes(x.title))) await st.session.getState().closeSession(x.id);
        return true;
      }, MANY, { label: 'empty the strip' });
    });
    await s.part('split', async () => {
      await openTab(d, web);
      await splitRight(d, web);
      await until(d, () => document.querySelectorAll('[data-tabbar]').length === 2, null, 'two panes');
      await s.shot('tabs-split-right', { region: 'tabs' });
      await emit(d, 'conduit:split-down');
      await s.shot('tabs-split-down', { region: 'tabs' });
    });
  },
});
