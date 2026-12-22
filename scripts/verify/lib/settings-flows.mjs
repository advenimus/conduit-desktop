// Settings flows: open the Settings dialog on a tab, save or cancel it, the Security tab's idle
// lock, the Sync tab (status, Sync now, review tools, devices, notices), and the master password
// change (the vault row menu > Change password...).

import { bodyText, clickSelector, clickText, dispatchDocumentEvent, typeInto, waitFor, withTimeout } from './ui.mjs';
import { selectOption, setCheckbox, vaultRowMenu } from './ui-forms.mjs';
import { SELECTORS, clickIn, evaluateIn, existsIn, textIn } from './selectors.mjs';

/** Settings link ids (src/components/settings/SettingsHelpers.tsx); moved ones open the page that holds them now. */
export const SETTINGS_TABS = ['general', 'appearance', 'vaults', 'security', 'sessions/terminal', 'sessions/ssh', 'sessions/rdp', 'sessions/vnc', 'sessions/web', 'ai/agent', 'ai/activity', 'memory', 'backup', 'sync', 'mobile', 'remotes', 'team', 'account'];
const SETTINGS_ROOT = SELECTORS.settingsRoot.hook;
const IDLE_LOCK_SELECT = 'select[aria-label="Lock vaults when idle"]';
const SYNC_TOOL_BUTTONS = ['Review changes', 'Recently deleted', 'Other copies'];
const CHANGE_PW_TITLE = 'Change password';
export const ERASE_DELETED_TEXT = 'Also permanently delete items in Recently deleted';

/** B1: the Settings panel carries data-cv-settings. */
export async function settingsOpen(device) {
  return withTimeout(device.page.evaluate((css) => document.querySelector(css) !== null, SETTINGS_ROOT), 10_000, `${device.name}: find Settings`);
}

/**
 * The dialog loads settings.json after it mounts and then replaces its form state, so an edit made
 * before that is lost. A settings_get issued now is answered after the dialog's own (IPC replies keep
 * their order); two frames later React has committed the loaded values.
 */
function settingsLoadedInPage() {
  return window.electron.invoke('settings_get').then(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
  }));
}

/** Opens Settings on `tab` (the conduit:settings event the sidebar and menu send), loaded and editable. */
export async function openSettings(device, tab = 'general') {
  if (!SETTINGS_TABS.includes(tab)) throw new Error(`Unknown settings tab "${tab}". Use one of ${SETTINGS_TABS.join(', ')}`);
  await dispatchDocumentEvent(device, 'conduit:settings', { tab });
  await waitFor(() => settingsOpen(device), { timeoutMs: 15_000, label: `${device.name}: Settings dialog` });
  await withTimeout(device.page.evaluate(settingsLoadedInPage), 10_000, `${device.name}: Settings loaded`);
}

/** Clicks a Settings nav item by its label (General, Security, Backup, Sync, ...). */
export function switchSettingsTab(device, label) {
  return clickIn(device, label, SELECTORS.settingsNavButton, { scope: SETTINGS_ROOT, exact: true });
}

const DISCARD_QUESTION = 'Discard your changes?';

/** A page of status and actions (Backup, Sync, ...) with nothing to save ends in one Done button instead of Cancel and Save; Cancel on edited settings asks first. */
const footerLabels = (device) => device.page.evaluate((css) => [...document.querySelectorAll(css)].map((b) => b.textContent.trim()), `${SETTINGS_ROOT} ${SELECTORS.settingsFooterButton.hook}`);

async function closeSettingsWith(device, label) {
  const labels = await footerLabels(device);
  const button = labels.includes(label) ? label : 'Done';
  await clickIn(device, button, SELECTORS.settingsFooterButton, { scope: SETTINGS_ROOT, exact: true });
  if (button !== 'Save' && (await bodyText(device)).includes(DISCARD_QUESTION)) {
    await clickText(device, 'Discard', { exact: true, selector: '[data-dialog-content] button' });
  }
  await waitFor(async () => !(await settingsOpen(device)), { timeoutMs: 15_000, label: `${device.name}: Settings closed` });
}

/** [Save] (writes settings.json) and waits for the dialog to close. */
export const saveSettings = (device) => closeSettingsWith(device, 'Save');
export const cancelSettings = (device) => closeSettingsWith(device, 'Cancel');

const EXTERNAL_AGENTS_SWITCH = '[role="switch"][aria-label="Allow external agents"]';

/** AI tab: whether the "Allow external agents" switch shows on. */
export async function externalAgentsSwitchOn(device) {
  const checked = await withTimeout(
    device.page.evaluate((sel) => document.querySelector(sel)?.getAttribute('aria-checked') ?? null, `${SETTINGS_ROOT} ${EXTERNAL_AGENTS_SWITCH}`),
    10_000,
    `${device.name}: read the Allow external agents switch`,
  );
  if (checked === null) throw new Error(`${device.name}: no "Allow external agents" switch on the AI tab`);
  return checked === 'true';
}

/** AI tab: turns "Allow external agents" on or off, then Save. Returns what the switch showed before. */
export async function setAllowExternalAgents(device, on) {
  await openSettings(device, 'ai/agent');
  const before = await externalAgentsSwitchOn(device);
  if (before !== on) await clickSelector(device, `${SETTINGS_ROOT} ${EXTERNAL_AGENTS_SWITCH}`);
  if ((await externalAgentsSwitchOn(device)) !== on) throw new Error(`${device.name}: Allow external agents did not turn ${on ? 'on' : 'off'}`);
  await saveSettings(device);
  return before;
}

const FULL_AUTO_SWITCH = `${SETTINGS_ROOT} [data-cv-full-auto-setting]`;
const FULL_AUTO_DIALOG = '[data-cv-full-auto-dialog]';
const FULL_AUTO_SUBMIT = `${FULL_AUTO_DIALOG} button[type="submit"]`;

/** AI tab: whether "Allow Full auto" shows on; null while the switch is not on the screen. */
export function fullAutoSwitchOn(device) {
  return withTimeout(device.page.evaluate((sel) => {
    const el = document.querySelector(sel);
    return el && el.getAttribute('aria-checked') === 'true';
  }, FULL_AUTO_SWITCH), 10_000, `${device.name}: read the Allow Full auto switch`);
}

const allowButtonDisabled = (device) => device.page.evaluate((sel) => document.querySelector(sel)?.disabled ?? null, FULL_AUTO_SUBMIT);

/** With Settings open on the switch, which is off: the switch, the box in the warning, then its button. `beforeTick` runs while the warning shows and its button still waits for the box. */
export async function allowThroughTheWarning(device, { beforeTick = async () => {} } = {}) {
  await clickSelector(device, FULL_AUTO_SWITCH);
  await waitFor(async () => (await allowButtonDisabled(device)) === true, { timeoutMs: 10_000, label: `${device.name}: Allow Full auto waits for its box` });
  await beforeTick();
  await setCheckbox(device, 'I understand that agents can change things', true, { scope: FULL_AUTO_DIALOG });
  await waitFor(async () => (await allowButtonDisabled(device)) === false, { timeoutMs: 10_000, label: `${device.name}: Allow Full auto can be clicked` });
  await clickSelector(device, FULL_AUTO_SUBMIT);
  await waitFor(() => fullAutoSwitchOn(device), { timeoutMs: 10_000, label: `${device.name}: Full auto allowed` });
}

/** AI tab: allows Full auto as the user does. Does nothing when it shows on. */
export async function allowFullAuto(device) {
  await openSettings(device, 'ai/agent');
  if (!(await fullAutoSwitchOn(device))) await allowThroughTheWarning(device);
  await cancelSettings(device);
}

/** AI tab: turns "Allow Full auto" off. It acts at once, so Settings is closed with Cancel. */
export async function lockFullAuto(device) {
  await openSettings(device, 'ai/agent');
  await clickSelector(device, FULL_AUTO_SWITCH);
  await waitFor(async () => !(await fullAutoSwitchOn(device)), { timeoutMs: 10_000, label: `${device.name}: Full auto locked` });
  await cancelSettings(device);
}

const EXTERNAL_AGENT_MODE_SELECT = 'select[aria-label="External agent approval mode"]';

/** AI tab: the external agent approval mode the select shows ('ask', 'ask_for_changes' or 'full_auto'). */
export async function externalAgentModeShown(device) {
  await openSettings(device, 'ai/agent');
  const value = await withTimeout(
    device.page.evaluate((sel) => document.querySelector(sel)?.value ?? null, `${SETTINGS_ROOT} ${EXTERNAL_AGENT_MODE_SELECT}`),
    10_000,
    `${device.name}: read the external agent approval mode`,
  );
  if (value === null) throw new Error(`${device.name}: no external agent approval mode on the AI tab`);
  return value;
}

/** AI tab: picks the external agent approval mode, then Save, allowing Full auto first when that is the mode. Returns what the select showed before. */
export async function setExternalAgentMode(device, mode) {
  if (mode === 'full_auto') await allowFullAuto(device);
  const before = await externalAgentModeShown(device);
  await selectOption(device, `${SETTINGS_ROOT} ${EXTERNAL_AGENT_MODE_SELECT}`, mode);
  await saveSettings(device);
  return before;
}

/** Vaults > All vaults: "Lock vaults when idle" to `minutes` (0, 5, 15, 30 or 60), then Save. */
export async function setIdleLockMinutes(device, minutes) {
  await openSettings(device, 'vaults');
  await selectOption(device, `${SETTINGS_ROOT} ${IDLE_LOCK_SELECT}`, minutes);
  const shown = await withTimeout(device.page.evaluate((sel) => document.querySelector(sel)?.value, `${SETTINGS_ROOT} ${IDLE_LOCK_SELECT}`), 10_000, 'read idle select');
  if (shown !== String(minutes)) throw new Error(`${device.name}: idle lock select shows ${shown} after choosing ${minutes}`);
  await saveSettings(device);
}

function readSyncTabInPage(root, cv) {
  const { S } = cv;
  const el = document.querySelector(root);
  if (!el) return null;
  const read = (node) => node?.innerText?.trim() ?? null;
  const sections = [...el.querySelectorAll('h3')].map((h) => h.innerText.trim());
  const statusBox = cv.pickOne(el, S.syncStatus);
  const devices = cv.pickAll(el, S.deviceRow).map((row) => ({
    name: read(cv.pickOne(row, S.deviceName)) ?? '',
    line: read(cv.pickOne(row, S.deviceLine)) ?? '',
  }));
  const notices = cv.pickAll(el, S.syncNotice).map((n) => ({
    text: read(cv.pickOne(n, S.syncNoticeText)) ?? '',
    actions: [...n.querySelectorAll('button')].map((b) => b.innerText.trim()),
  }));
  const paused = cv.pickAll(el, S.syncPaused).map((p) => p.innerText.trim());
  return {
    sections,
    status: read(cv.pickOne(statusBox, S.syncStatusLabel)),
    detail: read(cv.pickOne(statusBox, S.syncStatusDetail)),
    plan: read(cv.pickOne(el, S.syncPlan)),
    devices,
    notices,
    paused,
    text: el.innerText,
  };
}

/** Opens Settings > Sync and reads it: {sections, status, detail, plan, devices, notices, paused, text}. */
export async function readSyncTab(device, { reopen = true } = {}) {
  if (reopen || !(await settingsOpen(device))) await openSettings(device, 'sync');
  return waitFor(async () => {
    const tab = await evaluateIn(device, readSyncTabInPage, SETTINGS_ROOT, { label: 'read Sync tab' });
    return tab?.sections.includes('Multi-device sync') ? tab : null;
  }, { timeoutMs: 15_000, label: `${device.name}: Sync tab` });
}

/** Settings > Sync > [Sync now]; waits until the button reads "Sync now" again. */
export async function syncNowFromSettings(device) {
  await readSyncTab(device);
  await clickText(device, 'Sync now', { exact: true, selector: `${SETTINGS_ROOT} button` });
  await waitFor(async () => (await bodyText(device)).includes('Sync now'), { timeoutMs: 30_000, label: `${device.name}: Sync now finished` });
}

/**
 * Settings > Sync > one of the review tools: 'Review changes', 'Recently deleted', 'Other copies'.
 * The panel opens above Settings, which stays open underneath (cancelSettings after the panel).
 */
export async function openSyncTool(device, tool) {
  if (!SYNC_TOOL_BUTTONS.includes(tool)) throw new Error(`Unknown sync tool "${tool}". Use ${SYNC_TOOL_BUTTONS.join(', ')}`);
  await readSyncTab(device);
  await clickText(device, tool, { selector: `${SETTINGS_ROOT} button` });
}

/** Clicks [Review] or [OK] on the Sync tab notice whose text includes `text`. */
export async function syncTabNoticeAction(device, text, label) {
  await readSyncTab(device);
  const done = await evaluateIn(device, ({ root, text, label }, cv) => {
    const notice = cv.find(root, cv.S.syncNotice).find((n) => (n.innerText ?? '').includes(text));
    const button = [...(notice?.querySelectorAll('button') ?? [])].find((b) => b.innerText.trim() === label);
    if (!button) return notice ? 'no button' : 'no notice';
    button.click();
    return 'clicked';
  }, { root: SETTINGS_ROOT, text, label }, { label: `notice [${label}]` });
  if (done !== 'clicked') throw new Error(`${device.name}: Sync tab notice "${text}" [${label}]: ${done}`);
}

/**
 * The vault row menu > Change password..., fills the three fields and submits. Resolves {ok: true} when the
 * dialog closes, {ok: false, error} when it shows an error. {eraseRecentlyDeleted: true} ticks "Also
 * permanently delete items in Recently deleted" (shown only for a synced vault) first.
 */
export async function changeMasterPassword(device, currentPassword, newPassword, { timeoutMs = 60_000, eraseRecentlyDeleted = false, vaultName = null } = {}) {
  await vaultRowMenu(device, 'change-password', { vaultName });
  await waitFor(async () => (await bodyText(device)).includes('Set a new master password for this vault'), { timeoutMs: 15_000, label: `${device.name}: Change Password dialog` });
  await typeInto(device, 'input[placeholder="Enter current password"]', currentPassword);
  await typeInto(device, 'input[placeholder="Enter new password"]', newPassword);
  await typeInto(device, 'input[placeholder="Confirm new password"]', newPassword);
  if (eraseRecentlyDeleted) await setCheckbox(device, ERASE_DELETED_TEXT, true, { scope: '[data-dialog-content] form' });
  await clickSelector(device, '[data-dialog-content] form button[type=submit]');
  return waitFor(async () => {
    const text = await bodyText(device);
    if (!text.includes('Set a new master password for this vault')) return { ok: true };
    const scope = { scope: '[data-dialog-content]' };
    if (await existsIn(device, SELECTORS.dialogError, scope)) {
      const error = (await textIn(device, SELECTORS.dialogError, scope)) ?? '';
      return { ok: false, error };
    }
    return null;
  }, { timeoutMs, label: `${device.name}: ${CHANGE_PW_TITLE} result` });
}
