/**
 * The startup vaults and automatic unlock in main (docs/AUTO_UNLOCK.md 4): the one-shot start, each
 * vault's automatic try, the escape hatch, the re-arm after a close, the proof record for turning
 * it on, and the IPC channels. The decisions live in startup-plan.ts, startup-attempts.ts,
 * auto-unlock-open.ts, auto-unlock-enable.ts and auto-unlock-lifecycle.ts; this file connects them
 * to Electron.
 */

import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { ipcMain, type BrowserWindow } from 'electron';
import { AppState } from '../services/state.js';
import { getAutoUnlockStore } from '../services/vault/auto-unlock-electron.js';
import { getBiometricService } from '../services/vault/biometric.js';
import { StartupSkip, probeMacModifiers } from '../services/vault/startup-modifiers.js';
import { readSettings, updateRecentVaults, writeSettings } from './settings.js';
import { StartupAttempt, type StartupVault } from './startup-vault-core.js';
import { lockPersonalVaultOf } from './vault-lock-flow.js';
import { personalTarget } from './personal-target.js';
import { StartupAttempts } from './startup-attempts.js';
import {
  encodeStartupVaults,
  parseStartupVaults,
  planStartupVaults,
  savedUnlockLineages,
  withStartupAdded,
  withStartupRemoved,
  type PersonalFacts,
  type StartPlan,
  type StartupItem,
  type StartupVaults,
} from './startup-plan.js';
import { onPersonalLocked, onPersonalUnlocked } from './vault-events.js';
import { openPersonalAndFinish } from './vault-unlock.js';
import { parseAutoUnlockArgs, runAutoUnlock } from './auto-unlock-open.js';
import { enableAutoUnlock, parseProof } from './auto-unlock-enable.js';
import { isBiometricEnabledForPath } from './biometric-lineage.js';
import { watchAccountChange, type AutoUnlockEvent, type LifecycleDeps } from './auto-unlock-lifecycle.js';

export const STARTUP_AGAIN_EVENT = 'vault-startup-again';
export const AUTO_UNLOCK_EVENT = 'auto-unlock-event';
const PROOF_WINDOW_MS = 120_000;
const INTERACTIVE_SOURCES: ReadonlySet<string> = new Set(['vault_unlock', 'biometric_unlock', 'vault_create', 'vault_initialize']);
const CHOOSE_VAULT_MESSAGE = 'Choose a vault to open at startup.';
const NAME_STARTUP_VAULT_MESSAGE = 'Name the startup vault to unlock.';
const LOG = '[startup-vault]';

export interface StartupStatus {
  readonly platform: NodeJS.Platform;
  readonly store: { readonly usable: boolean; readonly reason: string; readonly storeName: string };
  /** Every vault set to open at start, in order; null keeps the last team vault rule, [] is the Vault Hub. */
  readonly startupVaults: StartupVaults;
  /** The files of the startup vaults with a saved unlock, in order. */
  readonly savedPaths: readonly string[];
  /** The open personal vaults (by lineage id) that are unlocked and have a saved unlock. */
  readonly onVaultIds: readonly string[];
}

type PersonalItem = Extract<StartupItem, { readonly kind: 'personal' }>;

const attempts = new StartupAttempts(() => Date.now());
let skip = new StartupSkip(process.platform, false);
let launchHasUrl = false;
let firstShowSeen = false;
let recentUnlock: { readonly lineageId: string; readonly at: number } | null = null;
let probeDone: Promise<void> = Promise.resolve();

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

export function readStartupVaults(): StartupVaults {
  return parseStartupVaults(readSettings().startup_vault);
}

export function writeStartupVaults(next: StartupVaults): void {
  writeSettings({ ...readSettings(), startup_vault: encodeStartupVaults(next) });
}

function personalAt(list: StartupVaults, vaultPath: string): PersonalItem | null {
  return (list ?? []).find((v): v is PersonalItem => v.kind === 'personal' && v.path === vaultPath) ?? null;
}

function sendToRenderer(channel: string, payload?: unknown): void {
  const win = AppState.getInstance().getMainWindow();
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

export function lifecycleDeps(state: AppState = AppState.getInstance()): LifecycleDeps {
  return {
    store: getAutoUnlockStore(),
    readStartup: () => encodeStartupVaults(readStartupVaults()),
    writeStartup: (next) => writeStartupVaults(parseStartupVaults(next)),
    notify: (event: AutoUnlockEvent) => sendToRenderer(AUTO_UNLOCK_EVENT, event),
    lineageForPath: (p) => state.appSync.lineageForPath(p),
    userId: () => state.authService.getAuthState().user?.id ?? null,
  };
}

async function runProbe(target: StartupSkip): Promise<void> {
  const held = await probeMacModifiers(
    (command, args, timeoutMs) =>
      new Promise((resolve, reject) => {
        execFile(command, [...args], { timeout: timeoutMs }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
      }),
  );
  target.setProbeResult(held);
  if (held) console.info(`${LOG} modifier held at launch: skipping the startup vault`);
}

/** Called once at whenReady: the switch, and the macOS modifier probe (the plan waits for it). */
export function initStartupVault(opts: { readonly switchSet: boolean }): void {
  skip = new StartupSkip(process.platform, opts.switchSet);
  if (opts.switchSet) console.info(`${LOG} --no-startup-vault: skipping the startup vault`);
  if (process.platform === 'darwin') probeDone = runProbe(skip);
}

/** A conduit:// link arrived before the app was ready: this start never unlocks by itself. */
export function noteLaunchUrl(): void {
  launchHasUrl = true;
}

/** The escape-hatch collector's key events. */
export function attachStartupWindow(win: BrowserWindow): void {
  win.webContents.on('before-input-event', (_event, input) => {
    skip.noteInput(input, Date.now());
  });
}

/**
 * The app showed the main window: its launch show, then each time the tray, the Dock, a link or a
 * second launch brings it back. The first starts the escape-hatch collector; a later one re-arms
 * the start after a qualifying close. Counted from the app's own show calls, never from the
 * window's 'show' event: on macOS that event follows the window becoming visible on screen, so a
 * launch show that is not seen at once would make the next show count as the first.
 */
export function noteMainWindowShown(win: Pick<BrowserWindow, 'isDestroyed' | 'webContents'>): void {
  const now = Date.now();
  if (!firstShowSeen) {
    firstShowSeen = true;
    skip.startCollector(now);
    return;
  }
  if (!attempts.shown()) return;
  skip.rearm(now);
  console.info(`${LOG} window shown again after a close: startup vault re-armed`);
  if (!win.isDestroyed()) win.webContents.send(STARTUP_AGAIN_EVENT);
}

/** A second launch never re-arms with a link or a vault file on its command line (spec 4.6). */
export function noteSecondInstance(commandLine: readonly string[]): void {
  if (commandLine.some((arg) => arg.startsWith('conduit://') || arg.endsWith('.conduit'))) attempts.cancelRearm();
}

async function lineageMatches(state: AppState, item: PersonalItem): Promise<boolean> {
  if (item.lineageId === null) return false;
  try {
    return (await state.appSync.lineageForPath(item.path)) === item.lineageId;
  } catch (err) {
    console.warn(`${LOG} lineage lookup for a startup vault failed`, { name: errName(err) });
    return false;
  }
}

/** Each unlocked open personal vault that is one of the saved vaults. */
function openVaultsWithSaved(state: AppState, saved: readonly PersonalItem[]): string[] {
  return state.appSync
    .heldVaults()
    .filter((h) => h.vault.isUnlocked() && saved.some((v) => v.lineageId === h.lineageId))
    .map((h) => h.lineageId);
}

export async function buildStartupStatus(state: AppState = AppState.getInstance()): Promise<StartupStatus> {
  const store = getAutoUnlockStore();
  const s = await store.status();
  const list = readStartupVaults();
  const saved: PersonalItem[] = [];
  for (const item of list ?? []) {
    // A saved unlock counts only while the file at the path is still that vault (spec 3.7: another vault at the path).
    if (item.kind === 'personal' && item.lineageId !== null && store.hasEntry(item.lineageId) && (await lineageMatches(state, item))) saved.push(item);
  }
  return {
    platform: process.platform,
    store: { usable: s.usable, reason: s.reason, storeName: s.storeName },
    startupVaults: list,
    savedPaths: saved.map((v) => v.path),
    onVaultIds: openVaultsWithSaved(state, saved),
  };
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function factsOf(state: AppState, item: PersonalItem): Promise<PersonalFacts> {
  return {
    fileExists: fs.existsSync(item.path),
    lineageMatches: await lineageMatches(state, item),
    entryExists: item.lineageId !== null && getAutoUnlockStore().hasEntry(item.lineageId),
    alreadyOpen: state.appSync.heldForPath(item.path) !== null,
  };
}

const NO_FILE: PersonalFacts = { fileExists: false, lineageMatches: false, entryExists: false, alreadyOpen: false };

async function makePlan(state: AppState): Promise<StartPlan> {
  const start = attempts.consume();
  if (start === null) return { kind: 'none' };
  await probeDone;
  const settings = readSettings();
  const list = parseStartupVaults(settings.startup_vault);
  const store = getAutoUnlockStore();
  store.removeAllExcept(savedUnlockLineages(list));
  const storeUsable = (await store.status()).usable;
  if (!storeUsable) store.removeExposed();
  if (list !== null && list.length > 0) await delay(skip.remainingMs(Date.now()));
  const facts = new Map<string, PersonalFacts>();
  for (const item of list ?? []) if (item.kind === 'personal') facts.set(item.path, await factsOf(state, item));
  const { plan, autoVaultIds } = planStartupVaults({
    skipRequested: skip.isSkipRequested(),
    startup: list,
    lastVaultType: settings.last_vault_type,
    launchHasUrl,
    storeUsable,
    rearmed: start.rearmed,
    personalFacts: (item) => facts.get(item.path) ?? NO_FILE,
    teamOpen: (id) => state.teamVaultManager.openVaultIds().includes(id),
  });
  attempts.begin(autoVaultIds);
  console.info(`${LOG} startup plan`, { kind: plan.kind, automatic: autoVaultIds.length, skipped: plan.kind === 'hub' && plan.skipped !== undefined });
  return plan;
}

function record(args: unknown): Readonly<Record<string, unknown>> {
  return typeof args === 'object' && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

function vaultIdArg(args: unknown): string | null {
  const id = record(args).vaultId;
  return typeof id === 'string' && id !== '' ? id : null;
}

/** A vault_auto_unlock call is for the startup vault it names. Main picks its file. */
function autoUnlockDeps(state: AppState, vaultId: string | null) {
  if (vaultId === null) throw new Error(NAME_STARTUP_VAULT_MESSAGE);
  const id = attempts.plannedId(vaultId);
  const item = id === null ? null : ((readStartupVaults() ?? []).find((v): v is PersonalItem => v.kind === 'personal' && v.lineageId === id) ?? null);
  return {
    store: getAutoUnlockStore(),
    // A call for no planned vault gets a try that never started: only a typed password opens anything.
    attempt: attempts.attemptFor(vaultId) ?? new StartupAttempt(() => Date.now()),
    readStartup: () => item,
    authInitialized: () => state.authService.hasInitialized(),
    userId: () => state.authService.getAuthState().user?.id ?? null,
    // Opening a startup vault never closes another vault.
    prepare: async (p: string) => {
      state.selectVaultFile(p);
      updateRecentVaults(p);
    },
    open: (req: Parameters<typeof openPersonalAndFinish>[1], onRefused: Parameters<typeof openPersonalAndFinish>[2]) => openPersonalAndFinish(state, req, onRefused),
  };
}

/** Turning automatic unlock on for the open personal vault the call names (vaultId). */
function enableDeps(state: AppState, args: unknown) {
  let target: ReturnType<typeof personalTarget> | null = null;
  try {
    target = personalTarget(state, args);
  } catch {
    target = null;
  }
  return {
    store: getAutoUnlockStore(),
    isPersonalUnlocked: () => target !== null && target.vault.isUnlocked(),
    vaultPath: () => target?.path ?? '',
    lineage: async () => {
      if (target === null) return null;
      try {
        return (await state.appSync.lineageForPath(target.path)) ?? target.lineageId;
      } catch {
        return target.lineageId;
      }
    },
    masterPassword: () => (target === null ? null : state.backupSlotOf(target.vault).currentMasterPassword),
    hasRecentUnlock: (lineageId: string) => recentUnlock !== null && recentUnlock.lineageId === lineageId && Date.now() - recentUnlock.at < PROOF_WINDOW_MS,
    clearRecentUnlock: () => {
      recentUnlock = null;
    },
    biometricEnabled: async () => target !== null && (await isBiometricEnabledForPath(state, target.path)),
    authenticateBiometric: (reason: string) => getBiometricService().authenticate(reason),
    userId: () => state.authService.getAuthState().user?.id ?? null,
    writeStartup: (item: StartupVault) => {
      if (item.kind !== 'hub') writeStartupVaults(withStartupAdded(readStartupVaults(), item));
    },
    otherSavedUnlocks: () => savedUnlockLineages(readStartupVaults()),
  };
}

/** A startup choice: 'automatic' (null), 'hub' ([]), or one personal or team vault. */
async function parseChoice(state: AppState, args: unknown): Promise<StartupItem[] | null> {
  const a = record(args);
  if (a.kind === 'automatic') return null;
  if (a.kind === 'hub') return [];
  if (a.kind === 'team' && typeof a.teamVaultId === 'string' && a.teamVaultId !== '') return [{ kind: 'team', teamVaultId: a.teamVaultId }];
  if (a.kind === 'personal' && typeof a.path === 'string') {
    let lineageId: string | null = null;
    try {
      lineageId = await state.appSync.lineageForPath(a.path);
    } catch (err) {
      console.warn(`${LOG} lineage lookup for a new startup vault failed`, { name: errName(err) });
    }
    const parsed = parseStartupVaults({ kind: 'personal', path: a.path, lineageId });
    if (parsed !== null && parsed.length === 1) return [...parsed];
  }
  throw new Error(CHOOSE_VAULT_MESSAGE);
}

async function parseOneVault(state: AppState, args: unknown): Promise<StartupItem> {
  const chosen = await parseChoice(state, args);
  if (chosen === null || chosen.length !== 1) throw new Error(CHOOSE_VAULT_MESSAGE);
  return chosen[0];
}

/** Writes the startup vaults; only the vaults still among them keep a saved unlock. True when one was forgotten. */
function writeAndForget(next: StartupVaults): boolean {
  writeStartupVaults(next);
  return getAutoUnlockStore().removeAllExcept(savedUnlockLineages(next)) > 0;
}

/** A vault the user closed stops opening at start and its saved unlock goes; a setting left on the last-team-vault rule has nothing to remove. */
export function stopOpeningAtStart(item: StartupItem): void {
  const list = readStartupVaults();
  if (list === null) return;
  writeAndForget(withStartupRemoved(list, item));
}

/** startup_vault_set: the one choice replaces every startup vault. */
async function setStartup(state: AppState, args: unknown): Promise<{ status: StartupStatus; forgot: boolean }> {
  const next = await parseChoice(state, args);
  const forgot = writeAndForget(next);
  console.info(`${LOG} startup vault set`, { kind: next === null ? 'automatic' : (next[0]?.kind ?? 'hub'), forgot });
  return { status: await buildStartupStatus(state), forgot };
}

/** startup_vault_add: this vault opens at start too. */
async function addStartup(state: AppState, args: unknown): Promise<StartupStatus> {
  const item = await parseOneVault(state, args);
  writeStartupVaults(withStartupAdded(readStartupVaults(), item));
  console.info(`${LOG} startup vault added`, { kind: item.kind });
  return buildStartupStatus(state);
}

/** startup_vault_remove: this vault stops opening at start and its saved unlock goes; the others stay. */
async function removeStartup(state: AppState, args: unknown): Promise<{ status: StartupStatus; forgot: boolean }> {
  const item = await parseOneVault(state, args);
  const forgot = writeAndForget(withStartupRemoved(readStartupVaults(), item));
  console.info(`${LOG} startup vault removed`, { kind: item.kind, forgot });
  return { status: await buildStartupStatus(state), forgot };
}

/** auto_unlock_disable: the saved unlock of the vault at `vaultPath`; with no path, every one. */
function disableAutoUnlock(args: unknown): number {
  const vaultPath = record(args).vaultPath;
  const store = getAutoUnlockStore();
  if (typeof vaultPath !== 'string') return store.removeAll();
  const lineageId = personalAt(readStartupVaults(), vaultPath)?.lineageId ?? null;
  return lineageId !== null && store.removeEntry(lineageId) ? 1 : 0;
}

/** Lineages of the startup vaults among the files a lock closed (settings follow renames and moves). */
function startupIdsAt(paths: readonly string[]): string[] {
  return (readStartupVaults() ?? []).flatMap((v) => (v.kind === 'personal' && v.lineageId !== null && paths.includes(v.path) ? [v.lineageId] : []));
}

function listenForUnlockAndLock(): void {
  onPersonalUnlocked(({ source, lineageId }) => {
    if (source === 'auto_unlock') return;
    attempts.userUnlocked(lineageId);
    recentUnlock = INTERACTIVE_SOURCES.has(source) ? { lineageId, at: Date.now() } : null;
  });
  onPersonalLocked(({ cause, paths }) => {
    attempts.locked(cause === 'window-close', startupIdsAt(paths));
    recentUnlock = null;
  });
}

export function registerStartupVaultHandlers(): void {
  const state = AppState.getInstance();
  listenForUnlockAndLock();
  watchAccountChange(state.authService, lifecycleDeps(state));

  ipcMain.handle('vault_startup_plan', () => makePlan(state));
  ipcMain.handle('vault_startup_done', (_e, args) => {
    attempts.finish(vaultIdArg(args) ?? undefined);
  });
  // Go to Vault Hub while a startup vault opens: the open stops, and the vault it named locks if it already opened.
  ipcMain.handle('vault_startup_cancel', async (_e, args) => {
    attempts.finish();
    await state.appSync.cancelOpening();
    const vaultId = vaultIdArg(args);
    if (vaultId !== null) await lockPersonalVaultOf(state, vaultId);
  });
  ipcMain.handle('startup_input_focus', () => {
    skip.noteInputFocus();
  });
  ipcMain.handle('startup_vault_get', () => buildStartupStatus(state));
  ipcMain.handle('auto_unlock_status', () => buildStartupStatus(state));
  ipcMain.handle('startup_vault_set', (_e, args) => setStartup(state, args));
  ipcMain.handle('startup_vault_add', (_e, args) => addStartup(state, args));
  ipcMain.handle('startup_vault_remove', (_e, args) => removeStartup(state, args));
  ipcMain.handle('auto_unlock_enabled_for_path', async (_e, args) => {
    const vaultPath = record(args).vaultPath;
    return typeof vaultPath === 'string' && (await buildStartupStatus(state)).savedPaths.includes(vaultPath);
  });
  ipcMain.handle('auto_unlock_enable', async (_e, args) => {
    await enableAutoUnlock(enableDeps(state, args), parseProof(args));
    return buildStartupStatus(state);
  });
  ipcMain.handle('auto_unlock_disable', async (_e, args) => {
    const removed = disableAutoUnlock(args);
    console.info('[auto-unlock] turned off', { removed });
    return buildStartupStatus(state);
  });
  ipcMain.handle('vault_auto_unlock', async (_e, args) => runAutoUnlock(autoUnlockDeps(state, vaultIdArg(args)), parseAutoUnlockArgs(args)));
}
