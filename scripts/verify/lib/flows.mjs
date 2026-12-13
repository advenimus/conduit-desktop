// App flows built on ui.mjs: screens, sign-in, local mode, vault create/open/unlock/lock, entries,
// and the conflict review panel. They drive the real UI where the user would, and IPC where the
// renderer itself only calls IPC.

import fs from 'node:fs';
import { passwordSession } from './backend.mjs';
import { SELECTORS, SYNC_DIALOG, clickIn, existsIn } from './selectors.mjs';
import {
  bodyText,
  clickSelector,
  clickText,
  dispatchDocumentEvent,
  exists,
  invoke,
  mainEval,
  readSyncState,
  stubFileDialogs,
  typeInto,
  waitFor,
  waitForText,
  withTimeout,
} from './ui.mjs';

// With no vault open the window keeps its shell and the Vaults pane says this; the screen is still called 'hub'.
const HUB_TEXT = 'Select a vault to get started';
const AUTH_TEXT = 'Continue without signing in';
const PASSWORD_INPUT = 'input[placeholder="Enter master password"]';
const CONFIRM_INPUT = 'input[placeholder="Confirm master password"]';
const SUBMIT = '[data-dialog-content] form button[type=submit]';
const UNLOCK_TIMEOUT_MS = 60_000;

/** 'loading' | 'auth' | 'hub' (no vault open) | 'main'. The no-vault screen may have a dialog on top of it. */
export async function currentScreen(device) {
  const text = await bodyText(device, { timeoutMs: 10_000 });
  if (text.includes(AUTH_TEXT)) return 'auth';
  if (text.includes(HUB_TEXT)) return 'hub';
  if (text.trim() === '' || text.trim() === 'Loading...') return 'loading';
  return 'main';
}

export function waitForScreen(device, screen, { timeoutMs = 60_000 } = {}) {
  return waitFor(async () => (await currentScreen(device)) === screen, { timeoutMs, label: `${device.name}: ${screen} screen` });
}

/** Titles of the open sync dialogs (role=dialog with an aria-label; other dialogs have none, spec 8.3). */
export function openDialogs(device) {
  const titles = device.page.evaluate((css) =>
    [...document.querySelectorAll(css)].filter((el) => el.getClientRects().length > 0).map((el) => el.getAttribute('aria-label') ?? ''),
  SYNC_DIALOG);
  return withTimeout(titles, 10_000, `${device.name}: read dialogs`);
}

/** "Continue without signing in" on the sign-in screen, then the no-vault screen. */
export async function enterLocalMode(device) {
  await waitForScreen(device, 'auth');
  await clickText(device, AUTH_TEXT, { exact: true, selector: 'button' });
  await waitForScreen(device, 'hub');
}

/**
 * Opens the website's sign-in page the way the Sign In button does, with the browser held back, and
 * returns the state the app put on its address (the website echoes it on the handoff link).
 */
async function openSignInPage(device) {
  await mainEval(device, ({ shell }) => {
    globalThis.__verifyOpenExternal = shell.openExternal;
    globalThis.__verifyOpened = [];
    shell.openExternal = async (url) => {
      globalThis.__verifyOpened.push(url);
    };
  }, undefined, { label: 'hold the browser' });
  let opened = [];
  try {
    await invoke(device, 'auth_open_login');
  } finally {
    opened = await mainEval(device, ({ shell }) => {
      shell.openExternal = globalThis.__verifyOpenExternal;
      return globalThis.__verifyOpened;
    }, undefined, { label: 'release the browser' });
  }
  const state = opened.length ? new URL(opened[opened.length - 1]).searchParams.get('state') : null;
  if (!state) throw new Error(`${device.name}: the sign-in page opened with no state`);
  return state;
}

/**
 * Hands `user`'s session to the app the way the website does: a password session on the local
 * Appwrite, then the conduit://auth/callback link echoing the sign-in's state, through open-url. When
 * the app asks before switching accounts, the user agrees.
 */
export async function handOverSignIn(device, user) {
  const { userId, sessionSecret } = await passwordSession(user);
  const state = await openSignInPage(device);
  const url = `conduit://auth/callback#user_id=${userId}&session=${encodeURIComponent(sessionSecret)}&state=${state}`;
  await mainEval(device, ({ app, dialog }, link) => {
    if (!globalThis.__verifyAgreesToSignIn) {
      globalThis.__verifyAgreesToSignIn = true;
      const real = dialog.showMessageBox;
      dialog.showMessageBox = async (...args) => {
        const options = args.find((a) => a && typeof a === 'object' && typeof a.message === 'string');
        if (options?.message.startsWith('Sign in to Conduit as ')) return { response: 0, checkboxChecked: false };
        return real.apply(dialog, args);
      };
    }
    app.emit('open-url', { preventDefault() {} }, link);
  }, url, { label: 'deliver auth deep link' });
}

/** Signs `user` in through handOverSignIn. Resolves on the no-vault screen. */
export async function signIn(device, user) {
  await handOverSignIn(device, user);
  const state = await waitFor(async () => {
    const s = await invoke(device, 'auth_get_state', undefined, { timeoutMs: 10_000 });
    return s?.isAuthenticated && s.profile && s.user?.email?.toLowerCase() === user.email.toLowerCase() ? s : null;
  }, { timeoutMs: 30_000, label: `${device.name}: signed in as ${user.email}` });
  await waitForScreen(device, 'hub');
  return { email: state.user?.email ?? null, tier: state.profile?.tier?.name ?? null };
}

export async function signOut(device) {
  await invoke(device, 'auth_sign_out');
}

async function dismissBiometricOffer(device, text) {
  if (text.includes('Not Now')) await clickText(device, 'Not Now', { exact: true, selector: 'button', timeoutMs: 5_000 });
}

/**
 * Waits for the unlock attempt to settle: {outcome: 'unlocked'}, {outcome: 'dialog', dialogs, text}
 * for a sync dialog (take-over, password changed, damaged copy), or {outcome: 'error', text}.
 */
export function waitForUnlockOutcome(device, { timeoutMs = UNLOCK_TIMEOUT_MS } = {}) {
  return waitFor(async () => {
    const text = await bodyText(device, { timeoutMs: 10_000 });
    await dismissBiometricOffer(device, text);
    if (await invoke(device, 'vault_is_unlocked', undefined, { timeoutMs: 10_000 }) && !text.includes(HUB_TEXT)) {
      // vault_is_unlocked turns true when the working copy opens, before the unlock cycle and the
      // lease finish; sync_get_state names the vault only once the whole open has finished.
      return (await readSyncState(device))?.vault ? { outcome: 'unlocked' } : null;
    }
    const dialogs = await openDialogs(device);
    if (dialogs.length > 0) {
      // `text` was read before the dialog check and can predate both the dialog and the hub leaving: a
      // dialog the open vault raises right after unlocking (such as Syncing paused) is not an outcome.
      // The unlock form closes only after the open call returns, so the Hub can still show beside it; a
      // vault that sync_get_state already names has finished opening, so its dialog is not an outcome.
      const fresh = await bodyText(device, { timeoutMs: 10_000 });
      if (await invoke(device, 'vault_is_unlocked', undefined, { timeoutMs: 10_000 })) {
        if ((await readSyncState(device))?.vault) return { outcome: 'unlocked' };
        if (!fresh.includes(HUB_TEXT)) return null;
      }
      return { outcome: 'dialog', dialogs, text: fresh };
    }
    if (!text.includes('Please wait...') && (await existsIn(device, SELECTORS.dialogError, { scope: '[data-dialog-content]' }))) {
      return { outcome: 'error', text };
    }
    return null;
  }, { timeoutMs, label: `${device.name}: unlock outcome` });
}

async function expectUnlocked(device, action) {
  const res = await waitForUnlockOutcome(device);
  if (res.outcome !== 'unlocked') {
    throw new Error(`${device.name}: ${action} did not unlock (${res.outcome}${res.dialogs ? `: ${res.dialogs.join(', ')}` : ''})\n${res.text.slice(0, 600)}`);
  }
  return res;
}

/** "New Vault" in the Vaults pane with no vault open, the save dialog answered `filePath`, then the create form. */
export async function createVault(device, filePath, password) {
  if (fs.existsSync(filePath)) {
    throw new Error(`createVault: ${filePath} already exists, so the hub would open it instead; another scenario or suite used this folder`);
  }
  await waitForScreen(device, 'hub');
  await stubFileDialogs(device, filePath);
  await clickText(device, 'New Vault', { exact: true, selector: 'button' });
  await waitForText(device, 'Set a master password');
  await typeInto(device, PASSWORD_INPUT, password);
  await typeInto(device, CONFIRM_INPUT, password);
  await clickSelector(device, SUBMIT);
  return expectUnlocked(device, `create ${filePath}`);
}

/**
 * "Open Vault File" in the Vaults pane with no vault open, the open dialog answered `filePath`, then the unlock form.
 * Returns the outcome (see waitForUnlockOutcome) instead of throwing, so sync scenarios can
 * assert on take-over and error dialogs. Pass {expect: 'unlocked'} to throw on anything else.
 */
export async function openVault(device, filePath, password, { expect } = {}) {
  await waitForScreen(device, 'hub');
  await stubFileDialogs(device, filePath);
  await clickText(device, 'Open Vault File', { exact: true, selector: 'button' });
  await waitForText(device, 'Unlock Vault');
  await typeInto(device, PASSWORD_INPUT, password);
  await clickSelector(device, SUBMIT);
  if (expect === 'unlocked') return expectUnlocked(device, `open ${filePath}`);
  return waitForUnlockOutcome(device);
}

/**
 * Locks every vault the way Lock All Vaults does once the user has said go (the store action, awaited,
 * so the window has finished updating), which leaves the window in the app with locked rows and the
 * Vaults pane's no-vault block, where the flows that open a vault again start. The warning before it and the menu item
 * have their own scenario in the chats suite.
 */
export async function lockVault(device) {
  await withTimeout(
    device.page.evaluate(`import('/src/stores/vaultStore.ts').then(async (m) => {
      await m.useVaultStore.getState().lockAllVaults();
    })`),
    60_000,
    `${device.name}: lock every vault`,
  );
  await waitForScreen(device, 'hub');
}

/** Tells the renderer to reload entries, as the app does after MCP writes. */
export function refreshEntries(device) {
  return mainEval(device, ({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('vault:entry-changed');
  }, undefined, { label: 'refresh entries' });
}

export async function addEntry(device, fields = {}) {
  const entry = await invoke(device, 'entry_create', { name: 'Verify entry', entry_type: 'ssh', host: '10.0.0.10', port: 22, ...fields });
  await refreshEntries(device);
  return entry;
}

export async function updateEntry(device, id, patch) {
  const entry = await invoke(device, 'entry_update', { id, ...patch });
  await refreshEntries(device);
  return entry;
}

export async function deleteEntry(device, id) {
  await invoke(device, 'entry_delete', { id });
  await refreshEntries(device);
}

export function listEntries(device) {
  return invoke(device, 'entry_list');
}

/** Opens "Review changes" from the sync indicator or the review banner. */
export async function openConflictReview(device, { timeoutMs = 30_000 } = {}) {
  await waitFor(async () => {
    if (await existsIn(device, SELECTORS.reviewButton)) {
      await clickIn(device, null, SELECTORS.reviewButton, { timeoutMs: 5_000 });
      return true;
    }
    const text = await bodyText(device, { timeoutMs: 10_000 });
    if (/need(s)? review/.test(text)) {
      await clickText(device, 'Review', { exact: true, selector: 'button', timeoutMs: 5_000 });
      return true;
    }
    return false;
  }, { timeoutMs, label: `${device.name}: a review button` });
  await waitFor(() => exists(device, '[aria-label="Review changes"]'), { timeoutMs: 10_000, label: `${device.name}: review panel` });
}
