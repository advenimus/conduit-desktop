/**
 * IPC handlers for application settings.
 *
 * Port of src-tauri/src/commands/settings.rs
 */

import { ipcMain, app, dialog, shell, nativeTheme } from 'electron';
import { AppState } from '../services/state.js';
import path from 'node:path';
import fs from 'node:fs';
import { getDataDir } from '../services/env-config.js';
import { overwriteFileAtomic } from '../services/sync/paths.js';
import { getLocalNetworkStatus, localNetworkWarningsEnabled } from '../services/local-network.js';
import { setRelaunchOnQuit } from '../services/app-lifecycle.js';
import { clearRecentVaults, removeRecentVault, type RecentVaultDeps } from './recent-vaults.js';
import { encodeStartupVaults, parseStartupVaults, type StoredStartup } from './startup-plan.js';
import { APPEARANCE_MIGRATION_TABLE, applyAppearanceMigration, migrateAppearance, withNewerChoicesKept, type AppearanceSettings } from '../services/appearance-migration.js';
import { windowBackground } from '../services/appearance-palette.js';
import { externalAgentsSettingChanged } from '../ipc-server/external-agents.js';
import { HARDCODED_TERMINAL_DEFAULTS, withSafeTerminalFont, type TerminalGlobalDefaults } from '../services/terminal-font.js';
import { EXTERNAL_AGENT_MODE_START, savedExternalAgentMode, type ApprovalMode } from '../services/ai/approval-mode.js';
import { FULL_AUTO_LOCKED, modeUnderLock } from '../services/ai/full-auto-lock.js';
import { chatApprovals } from '../services/chats/chat-approvals.js';
import { parseTrustRecords, type TrustRecord } from './vault-trust-rules.js';
import { withLastTeamVaultForgotten, withTeamVaultHidden, withTeamVaultShown } from './hidden-team-vaults.js';
import { NO_CHAT_DEFAULTS, readChatDefaults, type ChatDefaults } from '../services/chats/chat-defaults.js';
import { parseMemoryHome, type HomeVault } from '../services/memory/default-home.js';
import { readForSave, readSaved } from './saved-file.js';
import { readLocalBackupSettings, type LegacyLocalBackup, type VaultLocalBackup } from './local-backup-settings.js';
import {
  AGENT_RULES_KEY_DUE,
  AGENT_RULES_KEY_FILE,
  AGENT_RULES_TAG,
  ALLOWED_UNTIL_QUIT,
  LOCKED_NOT_SAVED,
  LOCKED_UNDER_OLD_KEY,
  OLD_AGENT_RULES_KEY_FILE,
  RULES_UNTIL_QUIT,
  TRUST_ENDED,
  givesNothingNew,
  isSealed,
  newRulesKey,
  oldRulesVerdict,
  openRulesKey,
  pausedVerdict,
  rulesNote,
  rulesTag,
  rulesVerdict,
  withTrustEnded,
  type RulesKeyDeps,
  type RulesNote,
  type RulesReset,
  type RulesVerdict,
} from '../services/agent-rules-seal.js';

// Session default types — mirrored from src/types/entry.ts to avoid cross-boundary imports
interface RdpGlobalDefaults {
  resolution: string;
  colorDepth: number;
  sound: string;
  quality: string;
  clipboard: boolean;
  enableNla: boolean;
  enableHighDpi: boolean;
  displayScale: number;
}

interface WebGlobalDefaults {
  autofillEnabled: boolean;
  ignoreCertErrors: boolean;
  engine: string;
}

const HARDCODED_RDP_DEFAULTS: RdpGlobalDefaults = {
  resolution: "match_window", colorDepth: 32, sound: "local",
  quality: "good", clipboard: true, enableNla: true, enableHighDpi: false,
  displayScale: 1.0,
};

// A device-wide default gateway was dropped before release; gateways are vault entries now.
const STALE_GATEWAY_KEYS = ['gatewayEnabled', 'gatewayHostname', 'gatewayPort', 'gatewayTransport', 'gatewayBypassLocal'];

function withoutStaleGatewayKeys(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([k]) => !STALE_GATEWAY_KEYS.includes(k)));
}

const HARDCODED_WEB_DEFAULTS: WebGlobalDefaults = {
  autofillEnabled: false, ignoreCertErrors: false, engine: "auto",
};

interface SshGlobalDefaults {
  authMethodWhenKeyPresent: string;
}

const HARDCODED_SSH_DEFAULTS: SshGlobalDefaults = {
  authMethodWhenKeyPresent: 'key',
};

export interface AppSettings {
  theme: string;
  color_scheme: string;
  // Appearance (docs/VISUAL_REDESIGN.md 6.1); the migration in readSettings() fills them for older files
  icon_pack: string;
  appearance_version: number;
  default_shell: string;
  recent_vaults: string[];
  last_vault_path: string | null;
  ai_mode: 'api' | 'cli';
  cli_agent: 'claude' | 'codex';
  cli_font_size: number;
  default_working_directory: string | null;
  // Cached tier capabilities for offline/degraded mode
  cached_tier_capabilities?: Record<string, unknown>;
  cached_tier_timestamp?: string;
  cached_user_email?: string;
  // Local backup of older builds: one setting for every vault. Kept as stored, read only by the migration to local_backups
  local_backup_enabled: boolean;
  local_backup_path: string | null;
  local_backup_retention_days: number;
  // Local backup per personal vault, by its open-vault id; changed only through the local_backup_* handlers
  local_backups: Record<string, VaultLocalBackup>;
  // The older computer-wide setting, adopted by each vault that was backing up under it (local-backup-settings.ts)
  local_backup_legacy: LegacyLocalBackup | null;
  // Untested provider versions whose note a chat start already showed, as "claude@2.2.0"
  provider_version_notes_shown?: string[];
  // Vault Hub: last-used vault context for auto-connect on launch
  last_vault_type: 'personal' | 'team' | null;
  last_team_vault_id: string | null;
  // Team vaults the user removed from the Vaults panel on this computer; they stay in the Vault Hub
  hidden_team_vaults?: string[];
  // Onboarding wizard shown to first-time users
  onboarding_completed: boolean;
  // UI zoom scale (1.0 = 100%)
  ui_scale: number;
  // Local mode: app version when user chose "Continue without signing in"
  local_mode_accepted_version: string | null;
  // Default web session engine (Windows-only: 'webview2' enables M365 SSO)
  default_web_engine: 'auto' | 'chromium' | 'webview2';
  // Session type global defaults
  session_defaults_rdp: RdpGlobalDefaults;
  session_defaults_web: WebGlobalDefaults;
  session_defaults_terminal: TerminalGlobalDefaults;
  session_defaults_ssh: SshGlobalDefaults;
  // What's New dialog — track last version user saw release notes for
  last_seen_whats_new_version: string | null;
  // Biometric unlock — vault keys where user dismissed the setup prompt
  biometric_dismissed_vaults: string[];
  // Opt out of anonymous analytics (event-based product telemetry)
  analytics_opt_out: boolean;
  // Personal-vault multi-device sync; no UI, kept for support (docs/MULTI_DEVICE_SYNC.md 5.11)
  personal_sync_enabled: boolean;
  // Idle auto-lock of the personal vault in minutes; 0 = off
  vault_idle_lock_minutes: number;
  // What opens at startup (docs/AUTO_UNLOCK.md 3.5): null = the last team vault used; one vault or the Vault Hub in the single form, two or more as a list
  startup_vault: StoredStartup;
  // Beta update channel (docs/BETA_CHANNEL.md); undefined = follow the running version
  beta_updates?: boolean;
  // Lets programs outside Conduit use its tools; agents Conduit starts itself never need it
  allow_external_agents: boolean;
  // The one-time notice to users from before the switch that external agents are now off
  external_agents_notice_seen: boolean;
  // How external agents' calls are approved: one mode for every external agent
  external_agent_mode: ApprovalMode;
  // "Your agent needs you": a notification for a question (or an unlock) that waits while the window is closed or behind; the tray still counts them
  desktop_notifications: boolean;
  // "Your agent replied": a chat written to from this computer finished its reply while the window is not in front
  notify_agent_replied: boolean;
  // "Your agent is done": a scheduled chat finished a run while the window is not in front
  notify_agent_done: boolean;
  // Saved chats with no activity for this many days are deleted; 0 = never
  chat_auto_delete_days: number;
  // "Name chats automatically": a new chat is named after its first message by a small model on the user's own plan
  name_chats_automatically: boolean;
  // The approval mode used last in a chat, which a new chat starts in; undefined before any chat picked one
  chat_approval_mode?: ApprovalMode;
  // "Allow Full auto": until the user allows it, Full auto is locked; changed only through full_auto_allow_set
  full_auto_allowed: boolean;
  // What a new chat starts on (Settings > Chats and agents > New chats); unset values start a chat on the provider's defaults
  chat_defaults: ChatDefaults;
  // Trusted vaults on this computer; non-secret records changed only through vault_trust_grant and vault_trust_remove
  trusted_vaults: TrustRecord[];
  // "Use memory" in Settings > Memory: off, no chat on this computer loads or saves memories; changed only through memory_use_set
  use_memory: boolean;
  // The personal vault the user picked to hold memories about them; null = the default; changed only through memory_home_set
  memory_home: HomeVault | null;
}

const REMOVED_AGENT_PANEL_KEYS = ['default_engine', 'engine_picker_completed', 'removed_agent_notice', 'cached_engine_models'];

const defaultSettings: AppSettings = {
  theme: 'system',
  color_scheme: APPEARANCE_MIGRATION_TABLE.defaults.color_scheme,
  icon_pack: APPEARANCE_MIGRATION_TABLE.defaults.icon_pack,
  appearance_version: APPEARANCE_MIGRATION_TABLE.version,
  default_shell: 'default',
  recent_vaults: [],
  last_vault_path: null,
  ai_mode: 'api',
  cli_agent: 'claude',
  cli_font_size: 13,
  default_working_directory: null,
  local_backup_enabled: false,
  local_backup_path: null,
  local_backup_retention_days: 30,
  local_backups: {},
  local_backup_legacy: null,
  last_vault_type: null,
  last_team_vault_id: null,
  onboarding_completed: false,
  ui_scale: 1.0,
  local_mode_accepted_version: null,
  default_web_engine: 'auto',
  session_defaults_rdp: { ...HARDCODED_RDP_DEFAULTS },
  session_defaults_web: { ...HARDCODED_WEB_DEFAULTS },
  session_defaults_terminal: { ...HARDCODED_TERMINAL_DEFAULTS },
  session_defaults_ssh: { ...HARDCODED_SSH_DEFAULTS },
  last_seen_whats_new_version: null,
  biometric_dismissed_vaults: [],
  analytics_opt_out: false,
  personal_sync_enabled: true,
  vault_idle_lock_minutes: 0,
  startup_vault: null,
  allow_external_agents: false,
  external_agents_notice_seen: true,
  external_agent_mode: EXTERNAL_AGENT_MODE_START,
  desktop_notifications: true,
  notify_agent_replied: false,
  notify_agent_done: false,
  chat_auto_delete_days: 0,
  name_chats_automatically: true,
  full_auto_allowed: false,
  chat_defaults: NO_CHAT_DEFAULTS,
  trusted_vaults: [],
  use_memory: true,
  memory_home: null,
};

export function settingsPath(): string {
  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });
  return path.join(dataDir, 'settings.json');
}

let appearanceWriteBackFailed = false;

/** Writes the migrated appearance keys into the file once, leaving every other stored key as it was. */
function persistAppearanceMigration(filePath: string, raw: Record<string, unknown>, values: AppearanceSettings): void {
  if (appearanceWriteBackFailed) return;
  try {
    overwriteFileAtomic(filePath, JSON.stringify(withNewerChoicesKept(raw, applyAppearanceMigration(raw, values)), null, 2));
  } catch (err) {
    appearanceWriteBackFailed = true;
    console.warn('[settings] Could not save the migrated appearance settings; the migration will run again on each read:', err);
  }
}

/** Writes the per-vault backup keys into the file once, leaving every other stored key as it was. */
function persistLocalBackupMigration(filePath: string, values: Pick<AppSettings, 'local_backups' | 'local_backup_legacy'>): void {
  try {
    const current = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Record<string, unknown>;
    overwriteFileAtomic(filePath, JSON.stringify({ ...current, ...values }, null, 2));
  } catch (err) {
    console.warn('[settings] Could not save the per-vault backup settings; the migration will run again on the next read:', err);
  }
}

/** Settings that widen what an agent may do without asking. */
type AgentRules = Pick<AppSettings, 'allow_external_agents' | 'external_agent_mode' | 'trusted_vaults' | 'chat_approval_mode' | 'full_auto_allowed'>;

function agentRulesOf(settings: AppSettings): AgentRules {
  return {
    allow_external_agents: settings.allow_external_agents === true,
    external_agent_mode: savedExternalAgentMode(settings.external_agent_mode),
    trusted_vaults: parseTrustRecords(settings.trusted_vaults),
    chat_approval_mode: settings.chat_approval_mode,
    full_auto_allowed: settings.full_auto_allowed === true,
  };
}

/**
 * The agent rules as the app last read them at start or saved them itself. The file is read for them
 * once: another program that writes the file while Conduit runs does not change what agents may do.
 * At start `checkAgentRules` holds them only as far as their tag allows (agent-rules-seal.ts).
 */
let heldRules: { readonly file: string; readonly rules: AgentRules } | null = null;

/**
 * The key the app tags the agent rules with; set by `checkAgentRules`, null where no key store
 * protects it or the key did not open. `kept`: what the file held for the rules and their tag when
 * the key did not open, written back as it was until a key opens or the user starts the rules over.
 * `keyDue`: the rules were locked or reset but the key was not replaced, so an older copy of the file
 * still passes the check; the next save or start replaces it.
 */
let rules: { readonly file: string; readonly key: Buffer | null; readonly keyDue: boolean; readonly kept: Record<string, unknown> | null; readonly deps: RulesKeyDeps } | null = null;

export interface RulesCheckDeps extends RulesKeyDeps {
  /** Whether a saved or scheduled chat is in Full auto; asked once, where a build before the lock ran last. */
  fullAutoInChats(): Promise<boolean>;
}

let rulesNoteToGive: RulesNote | null = null;

const SEALED_KEYS = ['allow_external_agents', 'external_agent_mode', 'trusted_vaults', 'chat_approval_mode', 'full_auto_allowed', AGENT_RULES_TAG, TRUST_ENDED] as const;

function rawFile(filePath: string): Record<string, unknown> {
  try {
    return readSaved(filePath);
  } catch {
    return {};
  }
}

/** The file's own values for the sealed settings and their tag, only those it holds, with Full auto locked. */
function sealedPartOf(raw: Record<string, unknown>): Record<string, unknown> {
  return { ...Object.fromEntries(SEALED_KEYS.filter((k) => k in raw).map((k) => [k, raw[k]])), full_auto_allowed: false };
}

/**
 * At start, before anything acts on the agent rules: holds the rules the file's tag vouches for, or
 * the ones that ask most, and writes the file again when that changed what it holds.
 */
export async function checkAgentRules(deps: RulesCheckDeps): Promise<void> {
  const filePath = settingsPath();
  const stored = readSettingsFile(filePath);
  const raw = rawFile(filePath);
  const { verdict, key, keyDue } = (await checkOldSeal(deps, agentRulesOf(stored), raw)) ?? (await checkSeal(deps, agentRulesOf(stored), raw));
  const held: AgentRules = { ...verdict.rules, trusted_vaults: [...verdict.rules.trusted_vaults] };
  rules = { file: filePath, key, keyDue, kept: verdict.keepFile ? sealedPartOf(raw) : null, deps };
  heldRules = { file: filePath, rules: held };
  rulesNoteToGive = startNote(verdict.reset, keyDue || (key === null && raw[AGENT_RULES_KEY_DUE] === true), held.full_auto_allowed);
  if (verdict.reset !== null) console.warn('[settings] the agent settings were reset', { why: verdict.reset });
  if (verdict.write && fs.existsSync(filePath)) writeCheckedRules({ ...stored, ...held });
  chatApprovals.followFullAutoSetting(fullAutoAllowed);
}

/** The one note of a start; `keyDue`: this start could not replace the key that sealed "allowed" either. */
function startNote(reset: RulesReset | null, keyDue: boolean, allowed: boolean): RulesNote | null {
  if (reset !== null) return rulesNote(reset, keyDue);
  return keyDue && !allowed ? LOCKED_UNDER_OLD_KEY : null;
}

/** What the check found holds for this run even when it cannot be written; the next start checks again. */
function writeCheckedRules(settings: AppSettings): void {
  try {
    saveSettings(settings);
  } catch (err) {
    console.warn('[settings] the checked agent settings could not be written', { name: err instanceof Error ? err.name : 'Error' });
  }
}

interface CheckedRules {
  readonly verdict: RulesVerdict;
  readonly key: Buffer | null;
  readonly keyDue: boolean;
}

async function checkSeal(deps: RulesCheckDeps, stored: AgentRules, raw: Record<string, unknown>): Promise<CheckedRules> {
  const opened = await openRulesKey(deps);
  const verdict = withTrustEnded(rulesVerdict(stored, raw[AGENT_RULES_TAG], opened), raw[TRUST_ENDED]);
  // Dropped rules get a new key, so an older copy of the file put back later does not bring them back.
  const due = !opened.made && opened.key !== null && (verdict.write || raw[AGENT_RULES_KEY_DUE] === true);
  const replaced = due ? await newRulesKey(deps) : null;
  return { verdict: due ? { ...verdict, write: true } : verdict, key: replaced ?? opened.key, keyDue: due && replaced === null };
}

/** The rules as the build before the lock sealed them, to be written under a new key; null once that is done. */
async function checkOldSeal(deps: RulesCheckDeps, stored: AgentRules, raw: Record<string, unknown>): Promise<CheckedRules | null> {
  if (!fs.existsSync(oldRulesKeyFile())) return null;
  if (!fs.existsSync(settingsPath()) || (await isSealedAlready(deps, stored, raw))) {
    dropOldRulesKey();
    return null;
  }
  const old = await openRulesKey({ ...deps, keyFile: oldRulesKeyFile });
  const verdict = withTrustEnded(await oldRulesVerdict(stored, raw[AGENT_RULES_TAG], old, raw.full_auto_allowed === false, () => deps.fullAutoInChats()), raw[TRUST_ENDED]);
  const key = verdict.keepFile ? null : await newRulesKey(deps);
  return { verdict: key === null ? pausedVerdict(stored, true, old.storeUsable) : verdict, key, keyDue: false };
}

/** The app stopped after the new seal was written, before the old key was deleted. */
async function isSealedAlready(deps: RulesCheckDeps, stored: AgentRules, raw: Record<string, unknown>): Promise<boolean> {
  if (!fs.existsSync(agentRulesKeyFile())) return false;
  const { key } = await openRulesKey(deps);
  return key !== null && isSealed(stored, raw[AGENT_RULES_TAG], key);
}

/** The old seal is read once: with its key gone, no copy of the settings from before the update passes a check. */
function dropOldRulesKey(): void {
  try {
    fs.rmSync(oldRulesKeyFile(), { force: true });
  } catch (err) {
    console.warn('[settings] the key of the old agent settings seal could not be deleted; it is tried again', { name: err instanceof Error ? err.name : 'Error' });
  }
}

/** Whether the user allowed Full auto: as the check at start found it, or as they set it since. */
export function fullAutoAllowed(): boolean {
  return heldRules?.rules.full_auto_allowed === true;
}

/** Locking also moves what was in Full auto. A chat that is quiet is left asleep: it wakes under the lock. */
function holdFullAuto(allowed: boolean): void {
  const now = agentRulesOf(readSettings());
  const underLock = {
    external_agent_mode: modeUnderLock(now.external_agent_mode, allowed),
    chat_approval_mode: now.chat_approval_mode && modeUnderLock(now.chat_approval_mode, allowed),
  };
  heldRules = { file: settingsPath(), rules: { ...now, ...underLock, full_auto_allowed: allowed } };
  if (!allowed) chatApprovals.leaveFullAuto();
}

/** While Full auto is locked no save sets a mode to it; one that was already set to it may stay. */
function setsLockedMode(key: 'external_agent_mode' | 'chat_approval_mode', settings: AppSettings, stored: AppSettings): boolean {
  return !stored.full_auto_allowed && settings[key] === 'full_auto' && stored[key] !== 'full_auto';
}

function refuseLockedModes(settings: AppSettings, stored: AppSettings): void {
  if (setsLockedMode('external_agent_mode', settings, stored) || setsLockedMode('chat_approval_mode', settings, stored)) throw new Error(FULL_AUTO_LOCKED);
}

/** The settings screen's save over what is stored now, with the modes a lock moved since the save was sent left as the lock put them. */
function savedOver(stored: AppSettings, screen: AppSettings): AppSettings {
  const settings = fromSettingsScreen(screen, stored);
  return {
    ...settings,
    ...(setsLockedMode('external_agent_mode', settings, stored) ? { external_agent_mode: stored.external_agent_mode } : {}),
    ...(setsLockedMode('chat_approval_mode', settings, stored) ? { chat_approval_mode: stored.chat_approval_mode } : {}),
  };
}

/** Trust changes only with the master password, backups only from their own handlers and the appearance version only from the migration, never from a saved settings screen. */
function fromSettingsScreen(screen: AppSettings, stored: AppSettings): AppSettings {
  return {
    ...withSafeTerminalFont(screen),
    appearance_version: stored.appearance_version,
    chat_defaults: readChatDefaults(screen.chat_defaults),
    trusted_vaults: stored.trusted_vaults,
    full_auto_allowed: stored.full_auto_allowed,
    hidden_team_vaults: stored.hidden_team_vaults,
    local_backups: stored.local_backups,
    local_backup_legacy: stored.local_backup_legacy,
    use_memory: stored.use_memory,
    memory_home: stored.memory_home,
  };
}

/** The user's own switch in Settings: the one way Full auto is allowed. A save that fails leaves it locked; the note says when it will not last. */
async function allowFullAuto(): Promise<RulesNote | null> {
  const save = (): void => {
    holdFullAuto(true);
    try {
      writeSettings(readSettings());
    } catch (err) {
      holdFullAuto(false);
      throw err;
    }
  };
  return changeAgentRules({ ...readSettings(), full_auto_allowed: true }, save, ALLOWED_UNTIL_QUIT);
}

/** Locks Full auto at once, whatever happens to the file; the note says what is not in place yet, null when all is. */
async function lockFullAuto(): Promise<RulesNote | null> {
  holdFullAuto(false);
  if (rules !== null) rules = { ...rules, keyDue: true };
  try {
    saveSettings(readSettings());
    return (await renewRulesKey()) ? null : LOCKED_UNDER_OLD_KEY;
  } catch (err) {
    console.warn('[settings] the lock on Full auto could not be saved', { name: err instanceof Error ? err.name : 'Error' });
    return LOCKED_NOT_SAVED;
  }
}

let renewal: Promise<boolean> | null = null;

/**
 * Tags the rules with a new key, so a copy of the file saved while Full auto was allowed passes no
 * check later. False when no key could be made: it stays due. Rejects when the file cannot be written.
 */
function renewRulesKey(): Promise<boolean> {
  renewal ??= replaceRulesKey().finally(() => {
    renewal = null;
  });
  return renewal;
}

async function replaceRulesKey(): Promise<boolean> {
  const filePath = settingsPath();
  if (rules?.file !== filePath || rules.key === null) return true;
  const key = await newRulesKey(rules.deps);
  if (rules?.file !== filePath) return true;
  if (key === null) return false;
  rules = { ...rules, key, keyDue: false };
  saveSettings(readSettings());
  return true;
}

/** The key file the agent rules key is kept in. */
export function agentRulesKeyFile(): string {
  return path.join(getDataDir(), AGENT_RULES_KEY_FILE);
}

function oldRulesKeyFile(): string {
  return path.join(getDataDir(), OLD_AGENT_RULES_KEY_FILE);
}

/**
 * What the file holds for the agent rules and their tag: the tag made from the rules once checked,
 * the file's own rules and tag while its key does not open, left as it was before the check.
 */
function withRulesTag(filePath: string, settings: AppSettings): Record<string, unknown> {
  if (rules?.file !== filePath) return { ...settings };
  if (rules.kept !== null) {
    const rest: Record<string, unknown> = { ...settings };
    for (const k of SEALED_KEYS) delete rest[k];
    return { ...rest, ...rules.kept };
  }
  const { [AGENT_RULES_TAG]: _old, [AGENT_RULES_KEY_DUE]: _due, [TRUST_ENDED]: _ended, ...rest } = settings as AppSettings & Record<string, unknown>;
  if (rules.key === null) return rest;
  return { ...rest, [AGENT_RULES_TAG]: rulesTag(rules.key, agentRulesOf(settings)), ...(rules.keyDue ? { [AGENT_RULES_KEY_DUE]: true } : {}) };
}

/**
 * The user saves other agent rules while the key does not open: the rules start over with a new key,
 * so what they save lasts. False without a new key: their change then lasts until Conduit quits.
 */
async function startRulesOver(): Promise<boolean> {
  const filePath = settingsPath();
  if (rules?.file !== filePath || rules.kept === null) return false;
  const key = await newRulesKey(rules.deps);
  if (key === null || rules?.file !== filePath) return false;
  rules = { ...rules, key, keyDue: false, kept: null };
  return true;
}

/**
 * Every change the user makes to the agent rules but a lock goes through here. `asked` is what they ask for;
 * `save` writes it over what is stored by then, as a new key may be made first. A change that only takes rights away
 * is saved at once and again under that key. Gives `untilQuit` when no key keeps the change.
 */
export async function changeAgentRules(asked: AppSettings, save: () => void, untilQuit: RulesNote = RULES_UNTIL_QUIT): Promise<RulesNote | null> {
  const before = agentRulesOf(readSettings());
  const wanted = agentRulesOf(asked);
  const atOnce = givesNothingNew(before, wanted);
  if (atOnce) save();
  const startedOver = !sameRules(before, wanted) && (await startRulesOver());
  if (!atOnce) save();
  else if (startedOver) saveSettings(readSettings());
  return rulesEndWithRun() && !sameRules(before, agentRulesOf(readSettings())) ? untilQuit : null;
}

/** Trust of a vault `match` picks ended. While the key does not open, the kept rules stay as they were sealed, with a word beside them. */
export function endKeptTrust(match: (record: TrustRecord) => boolean): void {
  if (rules?.file !== settingsPath() || rules.kept === null || rules.kept[TRUST_ENDED] === true) return;
  if (!parseTrustRecords(rules.kept.trusted_vaults).some(match)) return;
  rules = { ...rules, kept: { ...rules.kept, [TRUST_ENDED]: true } };
  saveSettings(readSettings());
}

/** Leaves the note of a change for the window to take, in place of the one before it. */
export function leaveRulesNote(note: RulesNote | null): void {
  rulesNoteToGive = note;
}

const sameRules = (a: AgentRules, b: AgentRules): boolean => JSON.stringify(a) === JSON.stringify(b);

/** No key vouches for the rules in use, so the next start does not take them from the file. */
const rulesEndWithRun = (): boolean => rules?.file === settingsPath() && rules.key === null;

function withHeldRules(filePath: string, settings: AppSettings): AppSettings {
  // Not checked yet, so the file's word is not enough to allow Full auto.
  if (heldRules?.file !== filePath) heldRules = { file: filePath, rules: { ...agentRulesOf(settings), full_auto_allowed: false } };
  return { ...settings, ...heldRules.rules };
}

/** Read settings from disk (sync). Returns defaults if file doesn't exist. The agent rules come from memory once loaded. */
export function readSettings(): AppSettings {
  const filePath = settingsPath();
  return withHeldRules(filePath, readSettingsFile(filePath));
}

function readSettingsFile(filePath: string): AppSettings {
  if (!fs.existsSync(filePath)) {
    return { ...defaultSettings };
  }
  try {
    const contents = fs.readFileSync(filePath, 'utf-8');
    const raw = JSON.parse(contents);
    const rawRecord: Record<string, unknown> | null = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : null;
    // The version check must read the raw file: the defaults already hold the current appearance_version.
    const appearance = migrateAppearance(rawRecord);
    const parsed = applyAppearanceMigration({ ...defaultSettings, ...raw }, appearance.values) as AppSettings;
    if (appearance.changed && rawRecord) {
      persistAppearanceMigration(filePath, rawRecord, appearance.values);
    }
    if (rawRecord) {
      const backups = readLocalBackupSettings(rawRecord);
      parsed.local_backups = { ...backups.value.local_backups };
      parsed.local_backup_legacy = backups.value.local_backup_legacy;
      // Only a legacy setting to adopt needs writing: it must not grow with vault files known later.
      if (backups.migrated && backups.value.local_backup_legacy !== null) persistLocalBackupMigration(filePath, backups.value);
    }
    // Migrate existing users: if file existed but had no onboarding_completed,
    // mark as completed so existing users don't see the wizard
    if (raw.onboarding_completed === undefined) {
      parsed.onboarding_completed = true;
    }
    // A file from before the switch existed: that user may rely on external agents, so tell them once.
    if (raw.external_agents_notice_seen === undefined) {
      parsed.external_agents_notice_seen = false;
    }
    parsed.allow_external_agents = raw.allow_external_agents === true;
    parsed.external_agent_mode = savedExternalAgentMode(raw.external_agent_mode);
    parsed.desktop_notifications = raw.desktop_notifications !== false;
    parsed.notify_agent_replied = raw.notify_agent_replied === true;
    parsed.notify_agent_done = raw.notify_agent_done === true;
    parsed.use_memory = raw.use_memory !== false;
    parsed.name_chats_automatically = raw.name_chats_automatically !== false;
    parsed.memory_home = parseMemoryHome(raw.memory_home);
    // Remove stale default_ai_model from old settings files
    if ('default_ai_model' in parsed) {
      delete (parsed as Record<string, unknown>).default_ai_model;
    }
    // Remove stale local_backup_include_chat (chat history was removed)
    if ('local_backup_include_chat' in parsed) {
      delete (parsed as Record<string, unknown>).local_backup_include_chat;
    }
    // Remove stale terminal_mode (CLI agents are now always native terminals)
    if ('terminal_mode' in parsed) {
      delete (parsed as Record<string, unknown>).terminal_mode;
    }
    // Remove the agent panel's keys: the panel is gone, and chats keep their own provider
    for (const key of REMOVED_AGENT_PANEL_KEYS) {
      delete (parsed as unknown as Record<string, unknown>)[key];
    }
    // Remove stale sidebar_mode (never wired up; the sidebar pin lives in renderer storage)
    if ('sidebar_mode' in parsed) {
      delete (parsed as Record<string, unknown>).sidebar_mode;
    }
    parsed.startup_vault = encodeStartupVaults(parseStartupVaults(raw.startup_vault));
    parsed.trusted_vaults = parseTrustRecords(raw.trusted_vaults);
    parsed.chat_defaults = readChatDefaults(raw.chat_defaults);
    // Nested merge so files saved before a default existed still get it.
    if (raw.session_defaults_rdp && typeof raw.session_defaults_rdp === 'object' && !Array.isArray(raw.session_defaults_rdp)) {
      parsed.session_defaults_rdp = { ...HARDCODED_RDP_DEFAULTS, ...withoutStaleGatewayKeys(raw.session_defaults_rdp) };
    }
    // Migrate: populate session_defaults_web.engine from legacy default_web_engine
    if (!raw.session_defaults_web && raw.default_web_engine) {
      parsed.session_defaults_web = {
        ...HARDCODED_WEB_DEFAULTS,
        engine: raw.default_web_engine,
      };
    }
    return parsed;
  } catch {
    return { ...defaultSettings };
  }
}

/**
 * Write settings to disk (sync). The app's own writes are the only way the agent rules change, and they tag them.
 * "Allow Full auto" is written as held, never as passed: only the user's switch changes it.
 */
export function writeSettings(settings: AppSettings): void {
  saveSettings(settings);
  if (rules?.file !== settingsPath() || !rules.keyDue) return;
  renewRulesKey().catch((err: unknown) => console.warn('[settings] the agent settings could not be saved under their new key', { name: err instanceof Error ? err.name : 'Error' }));
}

function saveSettings(settings: AppSettings): void {
  const filePath = settingsPath();
  const saved: AppSettings = { ...settings, full_auto_allowed: heldRules?.file === filePath && heldRules.rules.full_auto_allowed };
  overwriteFileAtomic(filePath, JSON.stringify(withNewerChoicesKept(readForSave(filePath), withRulesTag(filePath, saved)), null, 2));
  heldRules = { file: filePath, rules: agentRulesOf(saved) };
  if (rules?.file === filePath && rules.key !== null && rules.kept === null) dropOldRulesKey();
}

/** Update recent_vaults and last_vault_path after opening/creating a vault. */
export function updateRecentVaults(vaultPath: string): void {
  const settings = readSettings();
  settings.last_vault_path = vaultPath;

  // Deduplicate and prepend the new path, cap at 10
  const filtered = settings.recent_vaults.filter((p) => p !== vaultPath);
  settings.recent_vaults = [vaultPath, ...filtered].slice(0, 10);

  writeSettings(settings);
}

async function recentVaultDeps(): Promise<RecentVaultDeps<AppSettings>> {
  const [{ removeBiometricForPath }, { getBiometricService }, { getAutoUnlockStore }, { endTrustOfRemoved }] = await Promise.all([
    import('./biometric-lineage.js'),
    import('../services/vault/biometric.js'),
    import('../services/vault/auto-unlock-electron.js'),
    import('./vault-trust.js'),
  ]);
  return {
    read: readSettings,
    write: writeSettings,
    removeBiometric: (vaultPath) => removeBiometricForPath(AppState.getInstance(), vaultPath),
    removeAllBiometric: () => getBiometricService().removeAll(),
    forgetAutoUnlockExcept: (keep) => getAutoUnlockStore().removeAllExcept(keep),
    endTrust: (vaultPath) => endTrustOfRemoved(AppState.getInstance(), { kind: 'personal', path: vaultPath }),
  };
}

/** Update the last-used vault context for Vault Hub auto-connect. */
export function updateLastVaultContext(type: 'personal' | 'team', teamVaultId?: string): void {
  const settings = readSettings();
  settings.last_vault_type = type;
  settings.last_team_vault_id = teamVaultId ?? null;
  writeSettings(settings);
}

/** The vault file leaves the recent list (and its startup entry and Touch ID password); returns the new list. */
export async function removeRecentVaultFromSettings(vaultPath: string): Promise<string[]> {
  return removeRecentVault(await recentVaultDeps(), vaultPath);
}

/** The team vault leaves the panel on this computer; returns the hidden list. */
export function hideTeamVault(teamVaultId: string): string[] {
  const next = withTeamVaultHidden(readSettings(), teamVaultId);
  writeSettings(next);
  return next.hidden_team_vaults ?? [];
}

/** The team vault shows in the panel again (it was opened). Writes only when it was hidden. */
export function showTeamVault(teamVaultId: string): void {
  const settings = readSettings();
  const next = withTeamVaultShown(settings, teamVaultId);
  if (next !== settings) writeSettings(next);
}

/** The "last team vault used" rule stops naming this vault, so a start no longer reopens it. */
export function forgetLastTeamVault(teamVaultId: string): void {
  const settings = readSettings();
  const next = withLastTeamVaultForgotten(settings, teamVaultId);
  if (next !== settings) writeSettings(next);
}

/** The native window background follows the saved scheme and mode (docs/VISUAL_REDESIGN.md 7.2). */
function refreshWindowBackground(settings: AppSettings): void {
  try {
    const win = AppState.getInstance().getMainWindow();
    if (!win || win.isDestroyed()) return;
    win.setBackgroundColor(windowBackground(settings, nativeTheme.shouldUseDarkColors));
  } catch (err) {
    console.warn('[settings] Could not update the window background color:', err);
  }
}

export function registerSettingsHandlers(): void {
  // ── app_get_version ─────────────────────────────────────────────────
  ipcMain.handle('app_get_version', () => app.getVersion());

  // ── settings_get ───────────────────────────────────────────────────
  ipcMain.handle('settings_get', async () => {
    return readSettings();
  });

  // ── settings_save ──────────────────────────────────────────────────
  ipcMain.handle('settings_save', async (_e, args: { settings: AppSettings }) => {
    const before = readSettings();
    const asked = fromSettingsScreen(args.settings, before);
    refuseLockedModes(asked, before);
    return changeAgentRules(asked, () => {
      // The user may have locked Full auto, or the app saved something else, while a new key was made.
      const stored = readSettings();
      const settings = savedOver(stored, args.settings);
      writeSettings(settings);
      externalAgentsSettingChanged(stored.allow_external_agents, settings.allow_external_agents, AppState.getInstance().approvalQueue);
      refreshWindowBackground(settings);
    });
  });

  // ── full_auto_allow_set ────────────────────────────────────────────
  // Other windows (the credential picker, the overlay) can send requests too; Settings is only in the main one.
  ipcMain.handle('full_auto_allow_set', async (e, args?: { allowed?: unknown }) => {
    if (e.sender !== AppState.getInstance().getMainWindow()?.webContents) throw new Error('Full auto can only be allowed in Settings.');
    if (typeof args?.allowed !== 'boolean') throw new Error('Say whether to allow Full auto.');
    return args.allowed ? allowFullAuto() : lockFullAuto();
  });

  // Given once, so a reloaded window does not show it again.
  ipcMain.handle('agent_rules_note_take', () => {
    const note = rulesNoteToGive;
    rulesNoteToGive = null;
    return note;
  });

  // ── settings_remove_recent_vault / settings_clear_recent_vaults ────
  ipcMain.handle('settings_remove_recent_vault', async (_e, args: { vaultPath: string }) => {
    if (typeof args?.vaultPath !== 'string') throw new Error('Invalid vault path');
    return removeRecentVaultFromSettings(args.vaultPath);
  });

  ipcMain.handle('settings_clear_recent_vaults', async () => {
    return clearRecentVaults(await recentVaultDeps());
  });

  // ── app_relaunch ──────────────────────────────────────────────────
  ipcMain.handle('app_relaunch', () => {
    setRelaunchOnQuit(true);
    app.quit();
  });

  // ── dialog_select_folder ────────────────────────────────────────────
  ipcMain.handle('dialog_select_folder', async (_e, args?: { title?: string }) => {
    const win = AppState.getInstance().getMainWindow();
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openDirectory'],
      title: args?.title ?? 'Select folder',
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  // ── local_network_status ────────────────────────────────────────────
  // Briefly cached rather than fixed at launch: the user may grant access in
  // System Settings and come straight back, and macOS applies that at once.
  ipcMain.handle('local_network_status', () =>
    localNetworkWarningsEnabled() ? getLocalNetworkStatus() : 'granted',
  );

  // ── open_local_network_settings ─────────────────────────────────────
  // macOS 27 has no URL anchor for the Local Network sub-pane, so this lands
  // on Privacy & Security and the user picks Local Network from the list.
  ipcMain.handle('open_local_network_settings', async () => {
    if (process.platform !== 'darwin') return false;
    try {
      await shell.openExternal(
        'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension',
      );
      return true;
    } catch (err) {
      console.error('[settings] Failed to open Local Network settings:', err);
      return false;
    }
  });
}
