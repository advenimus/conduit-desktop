// Small steps the areas are built from. They wait for what a person would see next, never for a time.

import fs from 'node:fs';
import net from 'node:net';
import { invoke, mainEval, sleep, stubFileDialogs, typeInto, waitFor } from '../ui.mjs';
import { refreshEntries } from '../flows.mjs';
import { menuPage, readMenuInPage } from '../inventory.mjs';
import { VAULT_PASSWORD, openEntry, vaultPath, withStores } from '../restyle-data.mjs';
import { startMockSsh } from '../promo-ssh.mjs';

const POLL_MS = 40;
const STEP_MS = 10_000;

/** Waits until `fn(arg)` is truthy in the page. */
export function until(device, fn, arg, label, { timeoutMs = STEP_MS } = {}) {
  return waitFor(() => device.page.evaluate(fn, arg), { timeoutMs, intervalMs: POLL_MS, label: `${device.name}: ${label}` });
}

const textInPage = ({ text, scope }) => [...document.querySelectorAll(scope)].some((el) => el.getClientRects().length > 0 && (el.innerText ?? '').includes(text));

/** Waits until `text` shows, anywhere or inside `scope`. */
export const see = (device, text, { scope = 'body', timeoutMs } = {}) => until(device, textInPage, { text, scope }, `"${text}" shows`, { timeoutMs });
export const gone = (device, text, { scope = 'body' } = {}) => until(device, ({ text: t, scope: s }) => ![...document.querySelectorAll(s)].some((el) => el.getClientRects().length > 0 && (el.innerText ?? '').includes(t)), { text, scope }, `"${text}" is gone`);
/** The previews of the icon packs draw another pack until their own has loaded. */
export const iconPacksIn = (device) => device.page.evaluate(async () => (await import('/design-system/icons/index.ts')).preloadAllIconPacks());
export const seeElement = (device, css, opts) => until(device, (s) => [...document.querySelectorAll(s)].some((el) => el.getClientRects().length > 0), css, `${css} shows`, opts);

function pressInPage({ label, scope, exact }) {
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const layer = (el) => Number.parseInt(getComputedStyle(el.closest('[data-cv-layer]') ?? el).zIndex, 10) || 0;
  const dialogs = [...document.querySelectorAll('[data-dialog-content]')].filter(shown);
  const top = dialogs.reduce((best, el) => (best === null || layer(el) >= layer(best) ? el : best), null);
  const roots = scope === null ? [top ?? document.body] : [...document.querySelectorAll(scope)].filter(shown);
  const names = (el) => [el.getAttribute('aria-label'), (el.innerText ?? '').trim(), el.getAttribute('title')].filter(Boolean);
  const fits = (el) => names(el).some((n) => (exact ? n === label : n.includes(label)));
  const controls = 'button, [role=button], [role=tab], [role=menuitem], [role=radio], [role=switch], [role=option], [role=treeitem], a, summary, label';
  for (const root of roots) {
    const el = [...root.querySelectorAll(controls)].filter(shown).find(fits);
    if (!el) continue;
    if (el.disabled) return 'disabled';
    el.scrollIntoView({ block: 'nearest' });
    el.click();
    return 'pressed';
  }
  return 'not there';
}

/** Presses the control named `label` (its accessible name, words or tooltip) in the dialog on top, else on the page, or inside `scope`. */
export function press(device, label, { scope = null, exact = true, timeoutMs = STEP_MS } = {}) {
  return waitFor(async () => {
    const res = await device.page.evaluate(pressInPage, { label, scope, exact });
    if (res !== 'pressed') throw new Error(res);
    return true;
  }, { timeoutMs, intervalMs: POLL_MS, label: `${device.name}: press "${label}"${scope ? ` in ${scope}` : ''}` });
}

/** Clicks the first visible element matching `css`. */
export const pressCss = (device, css) => until(device, (s) => {
  const el = [...document.querySelectorAll(s)].find((e) => e.getClientRects().length > 0 && !e.disabled);
  el?.scrollIntoView({ block: 'nearest' });
  el?.click();
  return Boolean(el);
}, css, `press ${css}`);

export const emit = (device, type, detail) => device.page.evaluate(({ type: t, detail: d }) => document.dispatchEvent(new CustomEvent(t, { detail: d })), { type, detail });

const dialogCount = (device) => device.page.evaluate(() => [...document.querySelectorAll('[data-dialog-content]')].filter((d) => d.getClientRects().length > 0).length);
export const dialogs = (device, count) => waitFor(async () => (await dialogCount(device)) === count, { timeoutMs: STEP_MS, intervalMs: POLL_MS, label: `${device.name}: ${count} dialog(s) open` });

/** Closes the dialog on top with the first of these buttons it has. */
export async function closeDialog(device, labels = ['Cancel', 'Close', 'Done', 'Not now', 'Later', 'OK', 'Keep editing']) {
  const before = await dialogCount(device);
  for (const label of labels) {
    if ((await device.page.evaluate(pressInPage, { label, scope: null, exact: true })) === 'pressed') break;
  }
  await waitFor(async () => (await dialogCount(device)) < before, { timeoutMs: STEP_MS, intervalMs: POLL_MS, label: `${device.name}: the dialog on top closed` });
}

/**
 * Flips "Address on the right" in the Vaults pane's menu, which hides or shows addresses there and on Home.
 * The keyboard is left nowhere, so no ring shows and no vault head shows its hidden controls.
 */
export async function pressAddressSetting(device) {
  await pressCss(device, '[data-cv-vault-switcher]');
  await see(device, 'Address on the right');
  await press(device, 'Address on the right');
  await device.page.keyboard.press('Escape');
  await gone(device, 'Open vault file');
  await device.page.evaluate(() => document.activeElement?.blur());
}

/** Opens the pinned Home or Chat tab, or the tab of a session. */
export async function openTab(device, id) {
  await pressCss(device, `[data-tabbar] [data-cv-tab="${id}"]`);
  await seeElement(device, `[data-tabbar] [data-cv-tab="${id}"][data-active]`);
}
export const HOME = '__home__';
export const CHAT = '__chat__';

/** Opens a page of the app by the function its links call, for example open(d, 'openDashboardForEntry', id). */
export const openPage = (device, fn, arg) => device.page.evaluate(async ([name, a]) => {
  const pages = await import('/src/lib/openDashboard.ts');
  pages[name](a);
}, [fn, arg]);

/** Closes every tab but the pinned ones. */
export const closeTabs = (device) => withStores(device, async (_, s) => {
  for (const x of [...s.session.getState().sessions]) if (!['__home__', '__chat__'].includes(x.id)) await s.session.getState().closeSession(x.id);
  return true;
}, null, { label: 'close every tab' });

/** A session card draws its session's screen again every second (src/lib/sessionPreview.ts). */
const PREVIEW_MS = 1_150;

/**
 * Waits until the session cards in view show what their sessions show now: nothing in them changed for one
 * of their rounds. Cards already seen at rest at this size, with this text, are not waited for again.
 */
export async function previewsDrawn(device) {
  const read = () => device.page.evaluate(() => [...document.querySelectorAll('[data-cv-session-preview]')]
    .map((el) => [el.getBoundingClientRect(), el])
    .filter(([r]) => r.height > 0 && r.bottom > 0 && r.top < window.innerHeight)
    .map(([r, el]) => `${Math.round(r.width)} ${el.innerText}`).join('\n--\n'));
  let shown = await read();
  for (let rounds = 0; shown !== '' && shown !== device.previewsAtRest && rounds < 6; rounds++) {
    await sleep(PREVIEW_MS);
    const now = await read();
    if (now === shown) device.previewsAtRest = now;
    shown = now;
  }
}

/** Changes an entry's address for the time `fn` needs it, then puts the shown one back. */
async function atAddress(device, id, address, shown, fn) {
  await invoke(device, 'entry_update', { id, ...address });
  await refreshEntries(device);
  await until(device, async ([entryId, port]) => {
    const { useEntryStore } = await import('/src/stores/entryStore.ts');
    return useEntryStore.getState().entries.find((e) => e.id === entryId)?.port === port;
  }, [id, address.port], 'the entry points at the test server');
  try {
    return await fn();
  } finally {
    await invoke(device, 'entry_update', { id, ...shown });
    await refreshEntries(device);
  }
}

const sessionStatus = (device, id, status) => waitFor(() => withStores(device, ([entryId, want], s) => s.session.getState().sessions.find((x) => x.entryId === entryId && x.status === want)?.id ?? null, [id, status]), {
  timeoutMs: 20_000, intervalMs: 80, label: `${device.name}: session ${status}`,
});

/** Collects what every terminal of the window prints, for terminalShows. Called once per device. */
export const listenToTerminals = (device) => device.page.evaluate(() => {
  globalThis.__cvPrinted = {};
  window.electron.on('terminal:data', ({ sessionId, data }) => {
    globalThis.__cvPrinted[sessionId] = (globalThis.__cvPrinted[sessionId] ?? '') + data;
  });
});

/** Waits until a terminal printed `text` and drew it. */
export async function terminalShows(device, sessionId, text) {
  await until(device, ([id, t]) => (globalThis.__cvPrinted?.[id] ?? '').includes(t), [sessionId, text], `the terminal prints "${text}"`);
  await device.page.evaluate(() => new Promise((done) => {
    let frames = 6;
    const next = () => (frames-- > 0 ? requestAnimationFrame(next) : done(true));
    next();
  }));
}

/** Opens SSH entry `id` against a local server that plays `shell` ({host, motd, history, typing}). `shown` is the address the entry keeps. */
export async function openSsh(ctx, device, id, shell, shown) {
  const server = await startMockSsh(ctx.run, shell);
  server.trustOn(device);
  const sessionId = await atAddress(device, id, { host: '127.0.0.1', port: server.port }, shown, async () => {
    await openEntry(device, id);
    return sessionStatus(device, id, 'connected');
  });
  await terminalShows(device, sessionId, shell.typing || shell.history.at(-1).out.slice(-20));
  return sessionId;
}

/** Opens SSH entry `id` against a local port that never answers: the connecting page stays up. */
export async function openSilentSsh(ctx, device, id, shown) {
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  ctx.run.onCleanup('stop the silent server', () => new Promise((resolve) => {
    for (const s of sockets) s.destroy();
    server.close(() => resolve());
  }));
  return atAddress(device, id, { host: '127.0.0.1', port: server.address().port }, shown, async () => {
    void openEntry(device, id).catch(() => {});
    return sessionStatus(device, id, 'connecting');
  });
}

/** Opens SSH entry `id` against a local port nothing listens on: the error page. */
export const openRefusedSsh = (device, id, shown) => atAddress(device, id, { host: '127.0.0.1', port: 1 }, shown, async () => {
  void openEntry(device, id).catch(() => {});
  return sessionStatus(device, id, 'disconnected');
});

/** Answers these main-process calls with fixed values: {channel: value}, or {channel: {byEntry: {id: value}, other}} by the entry asked about. */
export const answerCalls = (device, answers) => mainEval(device, ({ ipcMain }, all) => {
  for (const [channel, value] of Object.entries(all)) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, (_e, args) => (value?.byEntry ? (value.byEntry[args?.entryId] ?? value.other) : value));
  }
  return true;
}, answers, { label: 'answer calls' });

/** Makes a second vault next to the open one, as New vault does. `onDialog` runs while its filled form is open. */
export async function addVault(device, name, { onDialog } = {}) {
  const file = vaultPath(device, name);
  if (fs.existsSync(file)) throw new Error(`${file} already exists`);
  await stubFileDialogs(device, file);
  await emit(device, 'conduit:new-vault');
  await see(device, 'Set a master password');
  await typeInto(device, 'input[placeholder="Enter master password"]', VAULT_PASSWORD);
  await typeInto(device, 'input[placeholder="Confirm master password"]', VAULT_PASSWORD);
  await onDialog?.();
  await pressCss(device, '[data-dialog-content] form button[type=submit]');
  await seeElement(device, `[data-cv-vault-section][data-cv-vault-name="${name}"][data-cv-vault-state=open]`, { timeoutMs: 20_000 });
  await dialogs(device, 0);
}

/** Opens a popup menu with `open()` and returns its items once it is drawn. */
export async function openMenu(device, open) {
  await open();
  const { items } = await waitFor(async () => {
    const page = menuPage(device);
    const items = page && (await page.evaluate(readMenuInPage));
    return items?.length > 0 ? { items } : null;
  }, { timeoutMs: STEP_MS, intervalMs: POLL_MS, label: `${device.name}: popup menu` });
  return items;
}

/** Opens the submenu of `label` in the open popup menu, with the pointer on it. */
export async function openSubmenu(device, label) {
  const page = menuPage(device);
  const at = await page.evaluate((text) => {
    const el = [...document.querySelectorAll('[role=menuitem]')].find((e) => (e.querySelector('.l') ?? e).textContent.trim() === text);
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, sub: `s${el.getAttribute('data-sub')}` };
  }, label);
  await page.mouse.move(at.x, at.y, { steps: 3 });
  await waitFor(() => page.evaluate((id) => document.getElementById(id).getClientRects().length > 0, at.sub), { timeoutMs: STEP_MS, intervalMs: POLL_MS, label: `${device.name}: submenu ${label}` });
}
