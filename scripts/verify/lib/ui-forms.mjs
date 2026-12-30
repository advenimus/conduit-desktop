// Generic page helpers on top of ui.mjs: labeled inputs, selects and checkboxes (React-safe),
// buttons inside a titled dialog, sync banners, native menu items, split open/save dialog stubs,
// and toasts (they render in a separate overlay window; the launcher records them in main).

import { clickSelector, clickText, mainEval, waitFor, withTimeout } from './ui.mjs';
import { evaluateIn } from './selectors.mjs';
import { allowFullAuto } from './settings-flows.mjs';

const DEFAULT_TIMEOUT_MS = 30_000;

/** Polls `attempt()` until it returns `done`; on timeout the error names the last other result. */
export function retryUntil(attempt, done, { timeoutMs = DEFAULT_TIMEOUT_MS, label }) {
  return waitFor(async () => {
    const res = await attempt();
    if (res === done) return true;
    throw new Error(String(res));
  }, { timeoutMs, label });
}

function evaluateOn(page, device, fn, arg, label) {
  return withTimeout(page.evaluate(fn, arg), 10_000, `${device.name}: ${label}`);
}

/** CSS for the visible sync-style dialog titled `title` (role=dialog aria-label). */
export function dialogSelector(title) {
  return `[role=dialog][aria-label="${title.replace(/"/g, '\\"')}"]`;
}

function fillLabeledInPage({ label, value, scope, index }) {
  const root = scope ? document.querySelector(scope) : document;
  if (!root) return 'no scope';
  const labels = [...root.querySelectorAll('label')].filter((l) => l.getClientRects().length > 0);
  const own = (l) => (l.querySelector('span')?.innerText ?? l.innerText ?? '').trim();
  const match = labels.filter((l) => own(l) === label)[index];
  const input = match?.querySelector('input, textarea, select');
  if (!input) return 'no input';
  const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : input.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'filled';
}

/** Fills the input inside the <label> whose first span (or text) is exactly `label` (PasswordInput style). */
export async function typeIntoLabeled(device, label, value, { scope, index = 0, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  await retryUntil(() => evaluateOn(device.page, device, fillLabeledInPage, { label, value, scope, index }, `fill "${label}"`), 'filled', { timeoutMs, label: `${device.name}: labeled input "${label}"` });
}

function selectInPage({ selector, value }) {
  const el = [...document.querySelectorAll(selector)].find((e) => e.getClientRects().length > 0);
  if (!el) return 'missing';
  if (![...el.options].some((o) => o.value === String(value))) return `no option ${value}`;
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, String(value));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return 'selected';
}

/** Picks option `value` of the visible <select> matching `selector` so React sees it. */
export async function selectOption(device, selector, value, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  await retryUntil(() => evaluateOn(device.page, device, selectInPage, { selector, value }, `select ${selector}`), 'selected', { timeoutMs, label: `${device.name}: select ${selector} = ${value}` });
}

const CHAT_MODE_BUTTON = '[data-cv-chat] button[data-cv-chat-mode-button]';
const CHAT_MODE_MENU = 'body > div:not([aria-hidden="true"]) [data-cv-chat-mode-menu]';

/** Sets the approval mode of the chat in front: opens the pill's menu, clicks the mode, and waits for the pill to show it. Allows Full auto in Settings first when that is the mode. */
export async function selectChatMode(device, mode, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (mode === 'full_auto') await allowFullAuto(device);
  await clickSelector(device, CHAT_MODE_BUTTON, { timeoutMs });
  await clickSelector(device, `${CHAT_MODE_MENU} [data-cv-chat-mode-option="${mode}"]`, { timeoutMs });
  await waitFor(() => device.page.evaluate(({ button, menu, mode }) => {
    const shown = document.querySelector(button)?.closest('[data-cv-chat-mode]')?.getAttribute('data-cv-chat-mode');
    return shown === mode && document.querySelector(menu) === null;
  }, { button: CHAT_MODE_BUTTON, menu: CHAT_MODE_MENU, mode }), { timeoutMs, label: `${device.name}: approval mode ${mode}` });
}

function checkboxInPage({ text, scope, checked }) {
  const root = scope ? document.querySelector(scope) : document;
  const label = [...(root?.querySelectorAll('label') ?? [])].find((l) => l.getClientRects().length > 0 && (l.innerText ?? '').includes(text));
  const box = label?.querySelector('input[type=checkbox]');
  if (!box) return 'missing';
  if (box.disabled) return 'disabled';
  if (box.checked !== checked) box.click();
  return box.checked === checked ? 'ok' : 'unchanged';
}

/** Sets the checkbox inside the visible <label> containing `text` to `checked`. */
export async function setCheckbox(device, text, checked, { scope, timeoutMs = 15_000 } = {}) {
  await retryUntil(() => evaluateOn(device.page, device, checkboxInPage, { text, scope, checked }, `checkbox "${text}"`), 'ok', { timeoutMs, label: `${device.name}: checkbox "${text}" -> ${checked}` });
}

/** Clicks button `label` (exact text) inside the visible dialog titled `title`. */
export function clickInDialog(device, title, label, opts = {}) {
  return clickText(device, label, { exact: true, selector: `${dialogSelector(title)} button`, ...opts });
}

function readBannersInPage(_, cv) {
  return [...document.querySelectorAll('[role=status]')]
    .filter((el) => el.getClientRects().length > 0)
    .map((el) => ({ text: (cv.pickOne(el, cv.S.bannerText)?.innerText ?? el.innerText ?? '').trim(), actions: [...el.querySelectorAll('button')].map((b) => b.innerText.trim()) }));
}

/** Text of each visible sync banner (role=status strip) with its button labels. */
export function banners(device) {
  return evaluateIn(device, readBannersInPage, null, { label: 'read banners' });
}

/** Waits for a banner whose text matches (string: includes; or RegExp); returns {text, actions}. */
export function waitForBanner(device, text, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const matches = (t) => (text instanceof RegExp ? text.test(t) : t.includes(text));
  return waitFor(async () => (await banners(device)).find((b) => matches(b.text)) ?? null, { timeoutMs, label: `${device.name}: banner ${text}` });
}

function clickBannerInPage({ text, label, isRegex }) {
  const re = isRegex ? new RegExp(text) : null;
  const banner = [...document.querySelectorAll('[role=status]')].find((el) => {
    const t = el.innerText ?? '';
    return el.getClientRects().length > 0 && (re ? re.test(t) : t.includes(text));
  });
  const button = [...(banner?.querySelectorAll('button') ?? [])].find((b) => b.innerText.trim() === label);
  if (!button) return banner ? 'no button' : 'no banner';
  if (button.disabled) return 'disabled';
  button.click();
  return 'clicked';
}

/** Clicks button `label` on the banner whose text matches `text`. */
export async function clickBannerAction(device, text, label, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const arg = { text: text instanceof RegExp ? text.source : text, label, isRegex: text instanceof RegExp };
  await retryUntil(() => evaluateOn(device.page, device, clickBannerInPage, arg, `banner [${label}]`), 'clicked', { timeoutMs, label: `${device.name}: banner ${text} [${label}]` });
}

/**
 * Makes the next native dialogs answer: `open` for showOpenDialog (a file or a folder), `save` for
 * showSaveDialog. A side left out is answered as canceled.
 */
export function stubDialogs(device, { open = null, save = null } = {}) {
  return mainEval(device, ({ dialog }, paths) => {
    dialog.showOpenDialog = async () => (paths.open ? { canceled: false, filePaths: [paths.open] } : { canceled: true, filePaths: [] });
    dialog.showSaveDialog = async () => (paths.save ? { canceled: false, filePath: paths.save } : { canceled: true, filePath: undefined });
  }, { open, save }, { label: 'stub open/save dialogs' });
}

/**
 * Chooses `action` ('rename', 'change-password', 'lock', 'close' ...) from the menu of a vault row in the
 * Vaults panel, the path a right click takes: the popup is answered with the item's id, so no native window
 * opens. Without `vaultName` the row is the open vault in front (the open one when only one is open), as the
 * File menu items this replaces acted on. Throws when no such row shows.
 */
export async function vaultRowMenu(device, action, { vaultName = null, timeoutMs = 15_000 } = {}) {
  await mainEval(device, ({ ipcMain }, answer) => {
    ipcMain.removeHandler('show_context_menu_popup');
    ipcMain.handle('show_context_menu_popup', async () => answer);
  }, action, { label: 'answer the vault row menu' });
  await waitFor(() => device.page.evaluate((name) => {
    const sections = [...document.querySelectorAll('[data-cv-vault-section]')];
    const open = sections.filter((s) => s.getAttribute('data-cv-vault-state') === 'open');
    const row = name !== null
      ? sections.find((s) => s.getAttribute('data-cv-vault-name') === name)
      : open.find((s) => s.getAttribute('aria-current') === 'true') ?? (open.length === 1 ? open[0] : null);
    const head = row?.querySelector('[data-cv-vault-head]');
    if (!head) return false;
    const r = head.getBoundingClientRect();
    head.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.x + 8, clientY: r.y + 8 }));
    return true;
  }, vaultName), { timeoutMs, label: `${device.name}: vault row menu (${vaultName ?? 'the vault in front'}) > ${action}` });
}

/** The toast overlay window of `device` (created on the first toast; hidden, not closed, after). */
export function overlayPage(device) {
  const page = device.app.windows().find((p) => p.url().includes('overlay.html'));
  if (!page) throw new Error(`${device.name}: no toast overlay window`);
  return page;
}

function readToastRecorder(device) {
  return mainEval(device, () => {
    const rec = globalThis.__cvToasts;
    return rec ? { log: rec.log, now: rec.now } : null;
  }, undefined, { label: 'read toasts' }).then((rec) => {
    if (!rec) throw new Error(`${device.name}: no toast recorder (the launcher installs it; is this a harness device?)`);
    return rec;
  });
}

/**
 * Every toast the renderer showed since launch, in order: [{id, type, title, message, actions, at}].
 * Recorded in the main process, so a 5-second toast is never missed.
 */
export async function toastLog(device) {
  return (await readToastRecorder(device)).log;
}

/** Position in the toast log; pass it as {after} to wait only for toasts that come later. */
export async function toastMark(device) {
  return (await toastLog(device)).length;
}

/** Toasts on screen now: [{title, actions}] (action labels). */
export async function toasts(device) {
  return (await readToastRecorder(device)).now.map((t) => ({ title: t.title, actions: t.actions.map((a) => a.label) }));
}

function titleMatches(title) {
  return (t) => (title instanceof RegExp ? title.test(t) : t.includes(title));
}

/**
 * Waits for a toast whose title matches (string: includes; or RegExp) among those logged at or after
 * position `after` (default 0: any since launch); returns the log entry.
 */
export function waitForToast(device, title, { after = 0, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const matches = titleMatches(title);
  return waitFor(async () => (await toastLog(device)).slice(after).find((t) => matches(t.title)) ?? null, {
    timeoutMs,
    label: `${device.name}: toast ${title}`,
  });
}

/**
 * Presses action `label` of the toast on screen whose title matches: the same overlay:action-clicked
 * message the overlay window sends, so it works while that window is still loading or hidden.
 */
export async function clickToastAction(device, title, label, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const matches = titleMatches(title);
  const actionId = await waitFor(async () => {
    const live = (await readToastRecorder(device)).now.find((t) => matches(t.title));
    if (!live) throw new Error('no such toast on screen');
    const action = live.actions.find((a) => a.label === label);
    if (!action) throw new Error(`toast has actions ${JSON.stringify(live.actions.map((a) => a.label))}`);
    return action.id;
  }, { timeoutMs, label: `${device.name}: toast ${title} [${label}]` });
  await mainEval(device, ({ ipcMain }, id) => {
    ipcMain.emit('overlay:action-clicked', { sender: null }, { actionId: id });
  }, actionId, { label: `toast action ${label}` });
}
