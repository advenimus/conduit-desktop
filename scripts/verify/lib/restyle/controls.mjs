// The list of controls on a screen: every heading, button, field, tab, row and named element, in the
// order the page has them, with its words, tooltip, accessible name and state. It is what proves that a
// new look lost nothing. One reference list per screen, the same for light and dark.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { captureInventory, compareInventory, normalizeInventory } from '../inventory.mjs';
import { canonicalText } from './canonical.mjs';
import { QUIET_FACTS } from './quiet-facts.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures', 'restyle');
export const CONTROLS_DIR = path.join(FIXTURES, 'controls');
export const CHANGES_FILE = path.join(FIXTURES, 'control-changes.json');

/** Elements beyond the plain HTML controls that a person can use, by role. */
const ROLES = ['tab', 'treeitem', 'switch', 'radio', 'checkbox', 'combobox', 'option', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'link'].map((r) => `[role=${r}]`).join(',');

const TOP_DIALOG = Object.freeze([{ last: '[data-dialog-content]' }]);
/** Parts of the window a picture's list can be about. */
export const REGIONS = Object.freeze({
  window: null,
  dialog: TOP_DIALOG,
  vaults: ['[data-cv-shell-vaults]'],
  chats: ['[data-cv-shell-chats]'],
  content: ['[data-content-area]'],
  tabs: ['[data-tabbar]'],
});

const everyString = (value) => {
  if (typeof value === 'string') return canonicalText(value);
  if (Array.isArray(value)) return value.map(everyString);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, everyString(v)]));
  return value;
};

const normal = (capture) => {
  const { kind, items } = normalizeInventory(everyString(capture));
  return { kind, items };
};

/** The controls of `region` (a REGIONS name) on the device's window, or on another of its pages, normalized. */
export async function readControls(device, name, region, page = device.page) {
  if (!Object.hasOwn(REGIONS, region)) throw new Error(`Unknown region "${region}". Use ${Object.keys(REGIONS).join(', ')}`);
  return normal(await captureInventory({ name: device.name, page }, { name, roots: REGIONS[region], extra: ROLES, skipWords: QUIET_FACTS }));
}

/** A menu read with captureMenu or captureAppMenu, normalized. */
export const menuControls = (items) => normal({ kind: 'menu', items });

const fileOf = (area) => path.join(CONTROLS_DIR, `${area}.json`);
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** The reference lists of `area`: {screen: {kind, items}}; empty before the first recording. */
export function loadControls(area) {
  return fs.existsSync(fileOf(area)) ? readJson(fileOf(area)).screens : {};
}

/** Changes the new design makes on purpose: [{screen, reason, changes}], see fixtures/restyle/control-changes.json. */
export const loadChanges = () => (fs.existsSync(CHANGES_FILE) ? readJson(CHANGES_FILE).deltas : []);

/** Writes the reference lists of `area`, one control per line so a review can read the difference. */
export function saveControls(area, screens) {
  const list = (items) => (items.length === 0 ? '[]' : `[\n${items.map((i) => `      ${JSON.stringify(i)}`).join(',\n')}\n    ]`);
  const body = Object.keys(screens).sort().map((name) => `    ${JSON.stringify(name)}: { "kind": ${JSON.stringify(screens[name].kind)}, "items": ${list(screens[name].items)} }`);
  fs.mkdirSync(CONTROLS_DIR, { recursive: true });
  fs.writeFileSync(fileOf(area), `{\n  "area": ${JSON.stringify(area)},\n  "screens": {\n${body.join(',\n')}\n  }\n}\n`);
}

/** Differences between a screen's reference and what is on it now, one line each. */
export function compareControls(screen, reference, now, changes = []) {
  return compareInventory({ screen, ...reference }, { screen, ...now }, changes).lines;
}
