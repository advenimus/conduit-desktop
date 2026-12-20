// Low-level page helpers that work in this app: IPC through window.electron.invoke, DOM clicks through
// page.evaluate (Playwright locator clicks time out here), React-safe input filling, screenshots.

const DEFAULT_TIMEOUT_MS = 30_000;
const CLICKABLE = 'button, [role=button], a, [role=menuitem], [role=tab], [role=option], label, li';

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Rejects after `ms`. Every call into a page goes through this: a blocked main thread must not hang the run. */
export function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function evaluate(device, fn, arg, { timeoutMs = DEFAULT_TIMEOUT_MS, label = 'page.evaluate' } = {}) {
  return withTimeout(device.page.evaluate(fn, arg), timeoutMs, `${device.name}: ${label}`);
}

/**
 * How the renderer names the vault of each kind of call when the caller names none: which
 * argument it fills, and with what. Every vault call names its vault; there is no selected vault.
 *   vault: the vault on screen (vaultInvoke), personal: the personal vault on screen,
 *   lineage: the personal vault on screen as a sync lineage, team: the team vault on screen,
 *   file: the vault file the window shows (the personal vault on screen, else the file last opened).
 */
const NAMING = [
  { pattern: /^(entry|folder|credential|secret|kb|password_history|export|import|connection_history|password_age|reachability)_|^vault_save$/, field: 'vaultId', from: 'vault' },
  { pattern: /^(cloud_sync_|cloud_vault_delete$|cloud_backup_list$|cloud_backup_restore$|cloud_vault_restore$|local_backup_)|^(biometric_enable|vault_rename|vault_change_password|auto_unlock_enable)$/, field: 'vaultId', from: 'personal' },
  { pattern: /^(sync_|vault_session_)/, field: 'lineageId', from: 'lineage' },
  { pattern: /^team_vault_(close|sync_now|sync_state)$/, field: 'teamVaultId', from: 'team' },
  { pattern: /^(vault_is_unlocked|vault_exists|vault_unlock|vault_initialize)$/, field: 'filePath', from: 'file' },
];

function namingOf(channel) {
  return NAMING.find((n) => n.pattern.test(channel)) ?? null;
}

/**
 * Calls an IPC channel like the renderer does: a vault call names the vault on screen when the
 * caller names none. Resolves {ok, value} or {ok: false, error}.
 */
export function invokeResult(device, channel, args, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return evaluate(
    device,
    async ({ channel, args, naming }) => {
      try {
        let sent = args;
        if (naming !== null && !(args && args[naming.field] !== undefined && args[naming.field] !== null)) {
          const report = await window.electron.invoke('open_vaults_list');
          const front = report?.vaults?.find((v) => v.id === report.activeId) ?? null;
          const personal = front?.kind === 'personal' ? front : null;
          const value =
            naming.from === 'vault' ? (front?.id ?? null)
            : naming.from === 'team' ? (front?.kind === 'team' ? front.id : null)
            : naming.from === 'file' ? (personal?.path ?? (await window.electron.invoke('vault_get_path')))
            : (personal?.id ?? null);
          sent = { ...(args ?? {}), [naming.field]: value };
        }
        return { ok: true, value: await window.electron.invoke(channel, sent) };
      } catch (err) {
        return { ok: false, error: String(err?.message ?? err) };
      }
    },
    { channel, args, naming: namingOf(channel) },
    { timeoutMs, label: `invoke ${channel}` },
  );
}

/** The kind of the vault on screen ('personal' with none in front), as the renderer's vault store derives it. */
export async function vaultTypeInFront(device) {
  const report = await invoke(device, 'open_vaults_list');
  return report?.vaults?.find((v) => v.id === report.activeId)?.kind ?? 'personal';
}

/** Automatic unlock is on for the personal vault on screen (the sidebar icon source). */
export async function autoUnlockOnInFront(device) {
  const [status, report] = await Promise.all([invoke(device, 'auto_unlock_status'), invoke(device, 'open_vaults_list')]);
  const front = report?.vaults?.find((v) => v.id === report.activeId);
  return front?.kind === 'personal' && (status?.onVaultIds ?? []).includes(front.id);
}

/** Calls an IPC channel and returns its value; a rejected handler throws. */
export async function invoke(device, channel, args, opts) {
  const res = await invokeResult(device, channel, args, opts);
  if (!res.ok) throw new Error(`${device.name}: ${channel} failed: ${res.error}`);
  return res.value;
}

/** Runs `fn(electronModule, arg)` in the device's main process. */
export function mainEval(device, fn, arg, { timeoutMs = DEFAULT_TIMEOUT_MS, label = 'main evaluate' } = {}) {
  return withTimeout(device.app.evaluate(fn, arg), timeoutMs, `${device.name}: ${label}`);
}

export function bodyText(device, opts) {
  return evaluate(device, () => document.body?.innerText ?? '', undefined, { label: 'read text', ...opts });
}

/**
 * Polls `predicate()` (a Node-side async function) until it returns something truthy, and returns it.
 * Errors inside the predicate count as "not yet" until the deadline.
 */
export async function waitFor(predicate, { timeoutMs = DEFAULT_TIMEOUT_MS, intervalMs = 250, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await sleep(intervalMs);
  }
  const why = lastError ? ` (last error: ${lastError.message})` : '';
  throw new Error(`Timed out after ${timeoutMs} ms waiting for ${label}${why}`);
}

/** Waits until the page text contains `text` (string or RegExp) and returns the full text. */
export function waitForText(device, text, opts = {}) {
  const matches = (t) => (text instanceof RegExp ? text.test(t) : t.includes(text));
  return waitFor(async () => {
    const t = await bodyText(device, { timeoutMs: 10_000 });
    return matches(t) ? t : null;
  }, { label: `${device.name}: text ${text}`, ...opts });
}

function clickInPage({ label, exact, selector, index, clickable }) {
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const text = (el) => (el.innerText ?? el.textContent ?? '').trim();
  const els = [...document.querySelectorAll(selector ?? clickable)].filter(visible);
  const match = label === null ? els : els.filter((el) => (exact ? text(el) === label : text(el).includes(label)));
  const el = match[index ?? 0];
  if (!el) return null;
  if (el.disabled) return 'disabled';
  el.scrollIntoView({ block: 'center' });
  el.click();
  return text(el).slice(0, 80) || el.tagName;
}

async function clickUntilFound(device, spec, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const what = spec.label === null ? spec.selector : `"${spec.label}"`;
  return waitFor(async () => {
    const res = await evaluate(device, clickInPage, { ...spec, clickable: CLICKABLE }, { timeoutMs: 10_000, label: `click ${what}` });
    return res && res !== 'disabled' ? res : null;
  }, { timeoutMs, label: `${device.name}: clickable ${what}` });
}

/** Clicks the first visible element whose text contains (or equals, with exact) `label`. */
export function clickText(device, label, { exact = false, selector, index = 0, timeoutMs } = {}) {
  return clickUntilFound(device, { label, exact, selector, index }, { timeoutMs });
}

/** Clicks the first (or index-th) visible element matching a CSS selector. */
export function clickSelector(device, selector, { index = 0, timeoutMs } = {}) {
  return clickUntilFound(device, { label: null, exact: false, selector, index }, { timeoutMs });
}

/** Sets an input's value so React sees it (native setter + input/change events). */
export async function typeInto(device, selector, value, { index = 0, timeoutMs } = {}) {
  const fill = ({ selector, value, index }) => {
    const els = [...document.querySelectorAll(selector)].filter((el) => el.getClientRects().length > 0);
    const el = els[index];
    if (!el) return false;
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  };
  await waitFor(() => evaluate(device, fill, { selector, value, index }, { timeoutMs: 10_000, label: `fill ${selector}` }), {
    timeoutMs,
    label: `${device.name}: input ${selector}`,
  });
}

export function exists(device, selector) {
  return evaluate(device, (s) => [...document.querySelectorAll(s)].some((el) => el.getClientRects().length > 0), selector, {
    timeoutMs: 10_000,
    label: `query ${selector}`,
  });
}

export function pressKey(device, key) {
  return withTimeout(device.page.keyboard.press(key), 10_000, `${device.name}: press ${key}`);
}

/** Dispatches a renderer document event, for example "conduit:lock-vault". */
export function dispatchDocumentEvent(device, type, detail) {
  return evaluate(device, ({ type, detail }) => document.dispatchEvent(new CustomEvent(type, { detail })), { type, detail }, {
    label: `dispatch ${type}`,
  });
}

/** Saves a PNG under .verify/<runId>/shots/ and returns its path. */
export async function screenshot(device, label) {
  const file = device.run.nextShotPath(`${device.name}-${label}`);
  await withTimeout(device.page.screenshot({ path: file }), 15_000, `${device.name}: screenshot ${label}`);
  return file;
}

/** The personal-vault sync state (sync_get_state): {enabled, vault, status, deviceLimit, ...}. */
export function readSyncState(device) {
  return invoke(device, 'sync_get_state', {});
}

/** Makes the next native open/save dialog in this device answer `filePath`. */
export function stubFileDialogs(device, filePath) {
  return mainEval(
    device,
    ({ dialog }, fp) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: fp });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fp] });
    },
    filePath,
    { label: 'stub file dialogs' },
  );
}
