// The words the restyle suite leaves out when it reads a control: the quiet facts the Vaults pane puts beside
// a name (an address or a folder's count at the end of a tree row, a vault's counts under its name), and the
// picture of a session on an "Open now" card of Home, so a row or a card is still compared by its name.
// Leaving them out must not hide them: the vaults area reads the facts here, the home area the pictures.

const ROW_FACT = '[data-meta]';
const VAULT_FACT = '[data-cv-vault-count]';
/** The card's screen is drawn text nobody can press or hear (`inert`, `aria-hidden`); it changes with every command. */
const CARD_PICTURE = '[data-cv-home-open] [data-cv-session-preview]';

/** Left out of the words of whatever holds them, and of nothing else: they are still listed if they are controls themselves. */
export const QUIET_FACTS = Object.freeze([`[role=treeitem] ${ROW_FACT}`, VAULT_FACT, CARD_PICTURE]);

/**
 * In-page: {count, rows}, what the pane says under the name of the vault `vault` and beside each row of
 * `rows` (names, which a row carries as a tooltip): the words a person sees, '' when a row shows none, null
 * when the vault's count or the row is not there. Self-contained for page.evaluate.
 */
export function readQuietFactsInPage({ pane, vault, rows, rowFact, vaultFact }) {
  const words = (el) => (el && el.getClientRects().length > 0 ? (el.innerText ?? '').replace(/\s+/g, ' ').trim() : '');
  const root = document.querySelector(pane);
  const count = root?.querySelector(`[data-cv-vault-name="${CSS.escape(vault)}"] ${vaultFact}`) ?? null;
  const all = [...(root?.querySelectorAll('[role=treeitem]') ?? [])];
  const row = (name) => all.find((r) => [...r.querySelectorAll('[title]')].some((e) => e.getAttribute('title') === name));
  return {
    count: count ? words(count) : null,
    rows: Object.fromEntries(rows.map((name) => [name, row(name) ? words(row(name).querySelector(rowFact)) : null])),
  };
}

/** What to hand readQuietFactsInPage to look for the facts `expected` ({vault, count, rows: {name: words}}) in `pane`. */
export const quietFactsQuery = (pane, expected) => ({ pane, vault: expected.vault, rows: Object.keys(expected.rows), rowFact: ROW_FACT, vaultFact: VAULT_FACT });

const said = (words) => (words === null ? 'is not there' : words === '' ? 'shows nothing' : `shows "${words}"`);

/** One line for each fact of `found` that is not the expected one. */
export function wrongQuietFacts(expected, found) {
  const rows = Object.entries(expected.rows).map(([name, words]) => [name, words, found.rows[name] ?? null]);
  const all = [[`the count of ${expected.vault}`, expected.count, found.count], ...rows];
  return all.filter(([, want, got]) => want !== got).map(([name, want, got]) => `${name} ${said(got)}, not ${want === '' ? 'nothing' : `"${want}"`}`);
}
