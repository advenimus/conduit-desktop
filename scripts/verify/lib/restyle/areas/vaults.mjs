// The Vaults pane: the tree, search, favorites, the vault menu, narrow and wide, several vaults, a locked one.

import { area } from '../area.mjs';
import { openAcme, openFolders, showPanes } from '../stage.mjs';
import { HOME, addVault, gone, openSsh, openTab, press, pressAddressSetting, pressCss, see, seeElement, until } from '../steps.mjs';
import { saved } from '../sync-mark.mjs';
import { ADDRESS, SHELLS } from '../data.mjs';
import { invoke, typeInto } from '../../ui.mjs';
import { ACME, selectEntry, withStores } from '../../restyle-data.mjs';
import { refreshEntries } from '../../flows.mjs';
import { quietFactsQuery, readQuietFactsInPage, wrongQuietFacts } from '../quiet-facts.mjs';

const PANE = '[data-cv-shell-vaults]';
const SEARCH = `${PANE} input[aria-label="Search all open vaults"]`;
const LONG = 'Customer portal web server in the Montreal data centre';

/** Of the sample vault: a server's address, a login's user name, a document's nothing, a web entry's host, a folder's and the vault's numbers. */
const QUIET = Object.freeze({
  vault: ACME,
  count: '19 entries',
  rows: { 'web-01': ADDRESS.web.host, 'Domain Admin': 'svc-admin', Runbook: '', Grafana: 'grafana.acme.example', Production: '7' },
});

/** The same rows once addresses are turned off: the folder keeps its number, and the open session is counted. */
const HIDDEN = Object.freeze({
  ...QUIET,
  count: '19 entries, 1 open',
  rows: { 'web-01': '', 'Domain Admin': '', Runbook: '', Grafana: '', Production: '7' },
});

async function readQuiet(s, stop, expected) {
  const found = await s.d.page.evaluate(readQuietFactsInPage, quietFactsQuery(PANE, expected));
  for (const line of wrongQuietFacts(expected, found)) s.rule(stop, false, line);
}

/**
 * Starts a drag of the row `from` and holds it over the row `over`. The events are made in the page, so no
 * pointer moves and nothing is dropped. `leave` takes it off again.
 */
const dragOver = (d, from, over) => d.page.evaluate(([a, b]) => {
  const row = (id) => document.querySelector(`[data-cv-shell-vaults] [data-node-id="${id}"]`);
  const dataTransfer = new DataTransfer();
  row(a).dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }));
  row(b).dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }));
  return true;
}, [from, over]);

const leave = (d, over) => d.page.evaluate((id) => {
  document.querySelector(`[data-cv-shell-vaults] [data-node-id="${id}"]`).dispatchEvent(new DragEvent('dragleave', { bubbles: true, relatedTarget: null }));
  return true;
}, over);

const outlined = (d, id, want) => until(d, ([node, on]) => (getComputedStyle(document.querySelector(`[data-cv-shell-vaults] [data-node-id="${node}"]`)).outlineStyle === 'solid') === on, [id, want], want ? 'the folder is marked as the drop target' : 'the drop mark is gone');

const paneWidth = (d, px) => withStores(d, (w, s) => {
  s.sidebar.getState().setVaultWidth(w);
  return true;
}, px, { label: 'vault pane width' });

/** A pointer over the head of a vault shows its other controls. */
async function hoverVault(d, name) {
  const box = await d.page.locator(`[data-cv-vault-name="${name}"] [data-cv-vault-head]`).boundingBox();
  await d.page.mouse.move(box.x + 60, box.y + box.height / 2);
}

export default area({
  id: 'vaults',
  title: 'Vaults pane: tree, search, favorites, vault menu, widths, several vaults, a locked one',
  device: 'rvau',
  async run(s) {
    const { d } = s;
    const { ids, folders } = await openAcme(d);
    await invoke(d, 'entry_update', { id: ids.web2, name: LONG });
    await refreshEntries(d);
    await openFolders(d, [folders.Production, folders.Databases]);
    await see(d, LONG, { scope: PANE });
    await saved(d);
    await openTab(d, HOME);
    await s.part('tree', () => s.shot('vaults', { region: 'vaults' }));
    await s.part('quiet facts', () => readQuiet(s, 'quiet facts', QUIET));
    await s.part('selected', async () => {
      await selectEntry(d, ids.api);
      await s.shot('vaults-selected', { region: 'vaults' });
      await selectEntry(d, null);
    });
    await s.part('hover', async () => {
      await hoverVault(d, ACME);
      await seeElement(d, `${PANE} [data-cv-vault-more]`);
      await s.shot('vaults-hover', { region: 'vaults', pointer: true });
    });
    await s.part('open session', async () => {
      await openSsh(s.ctx, d, ids.db, SHELLS.db, ADDRESS.db);
      await openTab(d, HOME);
      await saved(d);
      await s.shot('vaults-open-session', { region: 'vaults' });
    });
    await s.part('search', async () => {
      await typeInto(d, SEARCH, 'web');
      await gone(d, 'redis-cache', { scope: PANE });
      await s.shot('vaults-search', { region: 'vaults' });
      await typeInto(d, SEARCH, 'nothing like this');
      await see(d, 'No matches in open vaults', { scope: PANE });
      await s.shot('vaults-search-empty', { region: 'vaults' });
      await typeInto(d, SEARCH, '');
      await see(d, 'redis-cache', { scope: PANE });
    });
    await s.part('favorites', async () => {
      await press(d, 'Show favorites only', { scope: PANE });
      await gone(d, 'redis-cache', { scope: PANE });
      await s.shot('vaults-favorites', { region: 'vaults' });
      await press(d, 'Show all entries', { scope: PANE });
    });
    await s.part('menu', async () => {
      await pressCss(d, '[data-cv-vault-switcher]');
      await see(d, 'Open vault file');
      await s.shot('vaults-menu', { region: 'window' });
      await d.page.keyboard.press('Escape');
      await gone(d, 'Open vault file');
    });
    await s.part('widths', async () => {
      await paneWidth(d, 240);
      await s.shot('vaults-240', { region: 'vaults' });
      await paneWidth(d, 480);
      await s.shot('vaults-480', { region: 'vaults' });
      await paneWidth(d, 288);
    });
    await s.part('several', async () => {
      await addVault(d, 'Personal');
      await invoke(d, 'entry_create', { name: 'Home router', entry_type: 'web', host: 'http://192.168.1.1' });
      await refreshEntries(d);
      await see(d, 'Home router', { scope: PANE });
      await saved(d);
      await s.shot('vaults-two-open', { region: 'vaults' });
      await pressCss(d, '[data-cv-vault-name="Personal"] [data-cv-vault-lock]');
      await until(d, () => document.querySelector('[data-cv-vault-name="Personal"]')?.getAttribute('data-cv-vault-state') === 'locked', null, 'the second vault is locked');
      await s.shot('vaults-one-locked', { region: 'window' });
    });
    await s.part('without chats', async () => {
      await showPanes(d, { chats: false });
      await s.shot('vaults-chats-hidden', { region: 'window' });
      await showPanes(d, { chats: true });
    });
    // The stops the new design adds come last, so what they leave behind reaches no other stop.
    await s.part('addresses hidden', async () => {
      await pressAddressSetting(d);
      await readQuiet(s, 'vaults-addresses-hidden', HIDDEN);
      await s.shot('vaults-addresses-hidden', { region: 'vaults', added: true });
      await pressAddressSetting(d);
      await readQuiet(s, 'addresses shown again', { ...QUIET, count: HIDDEN.count });
    });
    await s.part('renaming', async () => {
      const field = `${PANE} input[aria-label="Rename web-01"]`;
      await d.page.locator(`${PANE} [data-node-id="${ids.web}"]`).focus();
      await d.page.keyboard.press('F2');
      await seeElement(d, field);
      await s.shot('vaults-renaming', { region: 'vaults', added: true });
      await d.page.keyboard.press('Escape');
      await until(d, (css) => !document.querySelector(css), field, 'the rename is called off');
    });
    await s.part('drag', async () => {
      await dragOver(d, ids.web, folders.Staging);
      await outlined(d, folders.Staging, true);
      await s.shot('vaults-drag-over', { region: 'vaults', added: true });
      await leave(d, folders.Staging);
      await outlined(d, folders.Staging, false);
      await selectEntry(d, null);
    });
  },
});
