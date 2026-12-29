// Home: with everything on it, in a wide and a narrow pane, scrolled, customized, and with an empty vault.

import { area } from '../area.mjs';
import { ADDRESS, SHELLS, fillHistory, needsAttention } from '../data.mjs';
import { NARROW, WIDE, openAcme, openFolders, showPanes, sizeWindow } from '../stage.mjs';
import { HOME, addVault, openSsh, openTab, pressAddressSetting, pressCss, press, see, seeElement, until } from '../steps.mjs';
import { saved } from '../sync-mark.mjs';
import { ACME, openEntry, startTestSite, withStores } from '../../restyle-data.mjs';
import { refreshEntries } from '../../flows.mjs';
import { invoke } from '../../ui.mjs';

const scrollHome = (d, to) => until(d, (where) => {
  const el = [...document.querySelectorAll('[data-cv-home]')].find((e) => e.getClientRects().length > 0);
  if (!el) return false;
  el.scrollTop = where === 'top' ? 0 : el.scrollHeight;
  return true;
}, to, `Home at its ${to}`);

const CARD = '[data-cv-home-open]';
const STATUS_HOST = 'https://status.acme.example';

/** Remote desktop tabs still connecting: no server here could answer them. */
const connectingTabs = (d, tabs) => withStores(d, (list, s) => {
  for (const tab of list) s.session.getState().addSession({ ...tab, status: 'connecting', metadata: {} });
  return true;
}, tabs, { label: 'remote desktop tabs' });

/**
 * Opens a session of every other kind next to the SSH one: a second shell, a web page, and two remote
 * desktops that are still connecting.
 */
async function openFourMore(s, ids, siteUrl) {
  const { d } = s;
  await openSsh(s.ctx, d, ids.db, SHELLS.db, ADDRESS.db);
  await invoke(d, 'entry_update', { id: ids.status, host: siteUrl });
  await refreshEntries(d);
  const web = await openEntry(d, ids.status);
  await until(d, async (id) => {
    const { useSessionStore } = await import('/src/stores/sessionStore.ts');
    return useSessionStore.getState().sessions.find((x) => x.id === id)?.status === 'connected';
  }, web, 'the web tab is connected');
  await invoke(d, 'entry_update', { id: ids.status, host: STATUS_HOST });
  await refreshEntries(d);
  await connectingTabs(d, [
    { id: 'restyle-rdp', type: 'rdp', title: 'DC-01', entryId: ids.dc },
    { id: 'restyle-vnc', type: 'vnc', title: 'Build Mac', entryId: ids.mac },
  ]);
}

/** Closes every session but the one of `keep`. */
const closeAllBut = (d, keep) => withStores(d, async (entryId, s) => {
  for (const x of [...s.session.getState().sessions]) {
    if (!['__home__', '__chat__'].includes(x.id) && x.entryId !== entryId) await s.session.getState().closeSession(x.id);
  }
  return true;
}, keep, { label: 'close the added sessions' });

/** The "Open now" cards: each name, and whether its picture, which the control lists leave out, shows anything. */
const openCards = (d) => d.page.evaluate((css) => [...document.querySelectorAll(css)].map((c) => {
  const picture = c.querySelector('[data-cv-session-preview]');
  return { name: c.querySelector('[data-home-name]').textContent, drawn: Boolean(picture.querySelector('img')) || picture.innerText.trim() !== '' };
}), CARD);

const cardsShow = (d, count) => until(d, ([css, n]) => document.querySelectorAll(css).length === n, [CARD, count], `${count} open cards`);

/** The first shell's card draws the second shell's screen, and the web card has its answer. */
const picturesDrawn = (d) => until(d, (css) => {
  const cards = [...document.querySelectorAll(css)];
  const shell = cards.some((c) => c.querySelector('[data-cv-session-preview=terminal]')?.innerText.includes('postgres@db-01'));
  const web = cards.map((c) => c.querySelector('[data-cv-session-preview=web]')).find(Boolean);
  return shell && Boolean(web && (web.querySelector('img') || web.innerText.trim() !== ''));
}, CARD, 'the cards draw their sessions');

/** What Home says outside the session pictures, which show whatever is on the other screen. */
const homeWords = (d) => d.page.evaluate(() => {
  const home = document.querySelector('[data-cv-home]').cloneNode(true);
  for (const el of home.querySelectorAll('[data-cv-session-preview]')) el.remove();
  return home.textContent;
});

export default area({
  id: 'home',
  title: 'Home: wide, narrow, scrolled, Customize, two vaults, an empty vault',
  device: 'rhom',
  async run(s) {
    const { d } = s;
    const { ids, folders } = await openAcme(d);
    await fillHistory(d, ids);
    const agent = await s.ctx.connectMcp(d, { clientName: 'claude-code' });
    await agent.callTool('kb_write', { scope: 'asset', entry_id: ids.web, kind: 'procedure', title: 'Restart the web stack', summary: 'Safe restart order for nginx and the shop', content: '## Steps\n\n1. systemctl restart shop\n2. systemctl reload nginx' });
    await refreshEntries(d);
    await openFolders(d, [folders.Production, folders.Databases]);
    await openSsh(s.ctx, d, ids.web, SHELLS.web, ADDRESS.web);
    await saved(d);
    await openTab(d, HOME);
    await see(d, '1 article to review');
    await see(d, 'Agent activity');
    await s.part('wide', () => s.shot('home', { region: 'window' }));
    await s.part('needs attention', async () => {
      await needsAttention(d);
      await see(d, '2 changes to review');
      await s.shot('home-needs-attention', { region: 'window' });
    });
    await s.part('scrolled', async () => {
      await scrollHome(d, 'bottom');
      await s.shot('home-scrolled', { region: false });
      await scrollHome(d, 'top');
    });
    await s.part('customize', async () => {
      await press(d, 'Customize');
      await see(d, 'Show on Home');
      await s.shot('home-customize', { region: 'window' });
      await press(d, 'Customize');
    });
    await s.part('panes hidden', async () => {
      await showPanes(d, { chats: false, vaults: false });
      await s.shot('home-no-panes', { region: 'window' });
      await showPanes(d, { chats: true, vaults: true });
    });
    await s.part('narrow', async () => {
      await sizeWindow(d, NARROW);
      await s.shot('home-narrow', { region: 'content' });
      await sizeWindow(d, WIDE);
    });
    await s.part('five open', async () => {
      const site = await startTestSite(s.ctx.run);
      await openFourMore(s, ids, site.url);
      await openTab(d, HOME);
      await cardsShow(d, 4);
      await picturesDrawn(d);
      await saved(d);
      await s.shot('home-open-now', { region: 'window', added: true });
      await press(d, 'Show all');
      await cardsShow(d, 5);
      // A card draws only while it is in view, and the fifth starts below the window.
      await until(d, (css) => {
        [...document.querySelectorAll(css)].at(-1).scrollIntoView({ block: 'nearest' });
        return true;
      }, CARD, 'the last card is in view');
      await see(d, 'deploy@web-01', { scope: CARD });
      const cards = await openCards(d);
      s.rule('home-open-now-all', cards.map((c) => c.name).join() === 'Build Mac,DC-01,Status page,db-01,web-01', `the cards are ${cards.map((c) => c.name).join()}`);
      for (const card of cards) s.rule('home-open-now-all', card.drawn, `the card of ${card.name} has an empty picture`);
      await s.shot('home-open-now-all', { region: 'window', added: true });
      await press(d, 'Show fewer');
      await scrollHome(d, 'top');
      await closeAllBut(d, ids.web);
      await openTab(d, HOME);
      await cardsShow(d, 1);
    });
    await s.part('addresses hidden', async () => {
      await pressAddressSetting(d);
      const words = await homeWords(d);
      for (const address of ['10.0.', 'grafana.acme.example']) s.rule('home-addresses-hidden', !words.includes(address), `Home still says ${address}`);
      await s.shot('home-addresses-hidden', { region: 'window', added: true });
      await pressAddressSetting(d);
      await see(d, ADDRESS.web.host, { scope: '[data-cv-home]' });
    });
    await s.part('empty vault', async () => {
      await addVault(d, 'Personal');
      await openTab(d, HOME);
      await see(d, `${ACME}: 19 entries`);
      await s.shot('home-two-vaults', { region: 'content' });
      const lock = `[data-cv-vault-name="${ACME}"] [data-cv-vault-lock]`;
      // A person's click gives Lock the focus too, and Unlock takes it over from there.
      await d.page.focus(lock);
      await pressCss(d, lock);
      await until(d, (name) => document.querySelector(`[data-cv-vault-name="${name}"]`)?.getAttribute('data-cv-vault-state') === 'locked', ACME, 'the first vault is locked');
      await seeElement(d, '[aria-label="Sync for Personal: Up to date"]');
      await s.shot('home-empty-vault', { region: 'window' });
    });
  },
});
