/**
 * The app's facade over personal-vault sync (spec 5.11, 6.3, 6.4, 6.6, 7.x, 11.2):
 * owns the per-launch identity (device.json, session nonce, incarnation registry), the Electron
 * hosts, the dev device-limit override, and every open personal vault (app-sync-vaults.ts), each
 * with its PersonalVaultRuntime and engine. Opening a vault never closes another. The
 * single-vault methods act on the selected vault (AppState.vault), the one an unlock opens into.
 * The nine unlock paths call openPersonalVault; lock, quit and sign-out run the bounded release
 * points; IPC reaches review and file actions through engineVault() (app-sync-review.ts,
 * app-sync-actions.ts); password change, backup snapshot and rename are in app-sync-flows.ts.
 * Integration layer: it may import vault-session, the engine never does. Team vaults never come
 * here.
 */

import { ringKeysOf } from './key-ring-port.js';
import path from 'node:path';
import {
  openPersonalVault,
  type OpenDeps,
  type OpenedPersonalVault,
  type OpenPersonalVaultInput,
  type OpenProgress,
  type UnlockSource,
} from '../vault-session/open-personal-vault.js';
import { resolveVaultLocation } from '../vault-session/open-location.js';
import { QUIT_RELEASE_TIMEOUT_MS } from '../vault-session/session-client.js';
import type { ConflictChoice, PersonalVaultRuntime } from '../vault-session/session-runtime.js';
import {
  createElectronSessionHost,
  createFocusTracker,
  type BusySources,
  type FocusTracker,
  type BackendSource,
} from '../vault-session/host-electron.js';
import type { BusyReport, SessionHost, VaultAccessHost } from '../vault-session/host.js';
import { createConsoleLogger, createNodeTimers, nodeRandom } from './host-node.js';
import { createElectronSyncHost, sendToAll, allWindows, type AuthSource, type SyncableVault, type WindowList } from './host-electron.js';
import { PERSONAL_SYNC_SETTING, personalSyncEnabled, type SettingsSource } from './host-electron-settings.js';
import { SYNC_LOG_PREFIX, type SyncHost, type SyncLogger, type WaitingState } from './host.js';
import { FINAL_CYCLE_CAP_MS } from './sync-engine.js';
import { hasConflict } from './conflicts.js';
import { TBL } from './types.js';
import { loadLaunchIdentity, type LaunchIdentity } from './app-sync-identity.js';
import { openInPlace } from './app-sync-open.js';
import { devDeviceLimitOverride, devLimitCollaborators } from './app-sync-dev.js';
import { devIgnoreOwnerTag } from './app-sync-dev-owner.js';
import { devAppVersionOverride } from './app-sync-dev-version.js';
import { exportClosedLineage, lineageForPath, pendingVaults, type LineageLookupDeps } from './app-sync-lineage.js';
import { exportUnsynced as exportOpen, sideFileTuples } from './app-sync-actions.js';
import { changeEnginePassword, renameEngineShared, snapshotEngineVault } from './app-sync-flows.js';
import { InvalidSyncRequest, ownershipDto, requireString } from './app-sync-dto-map.js';
import type { EngineVault } from './app-sync-review.js';
import type * as Dto from './app-sync-dto.js';
import { OPEN_IN_PROGRESS_MESSAGE, VAULT_ALREADY_OPEN_MESSAGE } from './app-sync-slot.js';
import { PersonalVaults, type HeldVault, type LockableVault } from './app-sync-vaults.js';
import { busyShare, type BusyRecord } from './app-sync-busy.js';
import { OwnCopyTickets } from '../vault-session/own-copy-tickets.js';
import { makeOwnCopy } from './app-sync-own-copy.js';
import { followSharedPath, type SharedPathChange } from './app-sync-binding.js';
import { observedEmitter, openFacts, VaultFacts, type VaultFactListener } from './app-sync-facts.js';

/** Event sent while an unlock waits for the cloud drive (4.4 G1), before the vault is open. */
export const OPEN_WAITING_EVENT = 'sync:open-waiting';
/** User-facing error when a sync action needs an open, syncing vault. */
export const SYNC_NOT_RUNNING_MESSAGE = 'Sync is not running for this vault. Unlock it and try again.';
export { OPEN_IN_PROGRESS_MESSAGE, VAULT_ALREADY_OPEN_MESSAGE } from './app-sync-slot.js';
export { WRONG_CURRENT_PASSWORD_MESSAGE } from './app-sync-flows.js';
/**
 * before-quit, for every open vault together: final cycle cap + release timeout + a margin for
 * teardown. Releases queue one at a time, so with many vaults the last may not be sent in time;
 * those leases expire on the server after 90 s, as after a crash.
 */
const NOT_OPENING_MESSAGE = 'No vault is being opened.';

/** The session host's vault access outside an open: each call goes to the vault being opened. */
function openingAccess(of: () => VaultAccessHost): VaultAccessHost {
  return {
    blockAccess: (reason) => of().blockAccess(reason),
    softLock: (reason) => of().softLock(reason),
    openPrivateInPlace: (p, password) => of().openPrivateInPlace(p, password),
    createPrivateInPlace: (p, password) => of().createPrivateInPlace(p, password),
  };
}

export const QUIT_FLUSH_CAP_MS = FINAL_CYCLE_CAP_MS + QUIT_RELEASE_TIMEOUT_MS + 1000;

export interface SettingsStore extends SettingsSource {
  /** Merge `patch` into settings.json (readSettings + writeSettings). */
  update(patch: Readonly<Record<string, unknown>>): void;
}

export interface AppSyncManagerDeps {
  readonly isPackaged: boolean;
  readonly appVersion: string;
  /** env-config getDataDir(). */
  readonly dataDir: string;
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** A new vault object for a file an unlock opens (the vault the open goes into). */
  readonly createVault: (vaultPath: string) => PersonalVaultObject;
  /** AppState.authService. */
  readonly auth: AuthSource & BackendSource;
  readonly settings: SettingsStore;
  readonly busy: BusySources;
  /** The open sessions with the vault each was opened from (each vault reports its own busy count). */
  readonly busyRecords?: () => readonly BusyRecord[];
  /** Soft lock and in-place opens of one vault object (main-process vault IPC module). */
  readonly accessFor: (vault: PersonalVaultObject) => VaultAccessHost;
  readonly windows?: WindowList;
  readonly logger?: SyncLogger;
  /** An open vault's shared file moved (rebind, Locate, rename): that vault and settings follow. */
  readonly onSharedPathChanged?: (change: SharedPathChange, vault: PersonalVaultObject) => void;
  /** The vault with this lineage id is now held (open or soft-locked) in `vault`, or left (null). */
  readonly onHeldChanged?: (lineageId: string, held: { readonly vault: PersonalVaultObject; readonly path: string } | null) => void;
}

/** What the manager needs of a personal ConduitVault. */
export type PersonalVaultObject = SyncableVault & LockableVault & {
  isUnlocked(): boolean;
  /** Older epoch keys for opening memory text sealed before a password change (ConduitVault). */
  setKeyRing?(ring: (() => readonly Buffer[]) | null): void;
};

type Held = HeldVault<PersonalVaultObject, OpenedPersonalVault>;

export interface PersonalOpenRequest {
  readonly path: string;
  readonly password: string;
  readonly previousPassword?: string | null;
  readonly source: UnlockSource;
  readonly takeover?: boolean;
  readonly create?: boolean;
  readonly recoverWorkingCopy?: boolean;
}

export interface PersonalOpenOutcome {
  readonly lineageId: string;
  readonly shared: boolean;
  /** The merge engine runs for this vault. */
  readonly engine: boolean;
  readonly firstCyclePending: boolean;
}

interface Started {
  readonly identity: LaunchIdentity;
  readonly syncHost: SyncHost;
  readonly sessionHost: SessionHost;
  readonly focus: FocusTracker;
  readonly devLimit: number | null;
  readonly ignoreOwnerTag: boolean;
  readonly lookup: LineageLookupDeps;
}

export class AppSyncManager {
  private started: Started | null = null;
  private readonly vaults: PersonalVaults<PersonalVaultObject, OpenedPersonalVault>;
  /** Open vaults whose shared file moved since they opened: lineage to the file now. */
  private readonly movedTo = new Map<string, string>();
  private continueWaiters: (() => void)[] = [];
  /** Lineages whose unsynced changes were exported this launch (5.11 turn-off rule). */
  private readonly exported = new Set<string>();
  private readonly logger: SyncLogger;
  /** "Make my own copy" keys (memory only), cleared on lock, sign-out and quit. */
  private readonly tickets = new OwnCopyTickets();
  private readonly facts = new VaultFacts();

  constructor(private readonly deps: AppSyncManagerDeps) {
    this.logger = deps.logger ?? createConsoleLogger();
    this.vaults = new PersonalVaults(this.logger, createNodeTimers(), (lineageId, held) => {
      this.movedTo.delete(lineageId);
      deps.onHeldChanged?.(lineageId, held === null ? null : { vault: held.vault, path: held.path });
    });
  }

  private pathOf(held: Held): string {
    return this.movedTo.get(held.lineageId) ?? held.path;
  }

  /** Once, after app 'ready' (powerMonitor and window events need it). */
  start(): void {
    if (this.started !== null) return;
    const { deps, logger } = this;
    const identity = loadLaunchIdentity({
      dataDir: deps.dataDir,
      platform: process.platform,
      home: deps.home,
      env: deps.env,
      appVersion: deps.appVersion,
      nowMs: Date.now(),
      randomUuid: () => nodeRandom.uuid(),
      logger,
    });
    const reportedVersion = devAppVersionOverride(deps.isPackaged, deps.env, logger) ?? deps.appVersion;
    const windowsHost = createElectronSyncHost({ ...deps, appVersion: reportedVersion, openingVault: () => this.requireOpening(), firstLaunchMs: () => identity.firstLaunchMs, logger });
    const syncHost: SyncHost = { ...windowsHost, events: observedEmitter(windowsHost.events, this.facts) };
    const focus = createFocusTracker(syncHost.clock, logger);
    const windowsSessionHost = createElectronSessionHost(syncHost, {
      backend: deps.auth,
      settings: deps.settings,
      busy: deps.busy,
      busyShare: (vaultKey, total) => this.busyShare(vaultKey, total),
      // Each open gets the access of the vault it opens into (openPersonalVault).
      access: openingAccess(() => deps.accessFor(this.requireOpening())),
      focus,
      windows: deps.windows,
    });
    const sessionHost: SessionHost = { ...windowsSessionHost, sessionEvents: observedEmitter(windowsSessionHost.sessionEvents, this.facts) };
    focus.onFocus(() => this.triggerFocus());
    sessionHost.power.onResume(() => this.triggerFocus());
    const lookup: LineageLookupDeps = {
      machineDir: identity.machineDir,
      stagingDir: path.join(identity.syncRoot, 'tmp'),
      replicaDeps: { host: syncHost, incarnations: identity.incarnations },
      host: syncHost,
    };
    this.started = { identity, syncHost, sessionHost, focus, devLimit: devDeviceLimitOverride(deps.isPackaged, deps.env, logger),
      ignoreOwnerTag: devIgnoreOwnerTag(deps.isPackaged, deps.env, logger),
      lookup,
    };
    logger.info(`${SYNC_LOG_PREFIX} sync manager started`, { enabled: this.isEnabled() });
  }

  /** Main-process listeners of opens, refused opens and the sync and session events of personal vaults. */
  onVaultFact(listener: VaultFactListener): void {
    this.facts.listen(listener);
  }

  /** settings personal_sync_enabled (on by default; no UI, support can turn it off). */
  isEnabled(): boolean {
    try {
      return personalSyncEnabled(this.deps.settings.read());
    } catch (err) {
      this.logger.warn(`${SYNC_LOG_PREFIX} settings unreadable; sync stays on`, { name: (err as Error)?.name ?? 'Error' });
      return true;
    }
  }

  /**
   * The vault at `vaultPath` would be engine-managed once opened (shared, sync on). Restores
   * use it to refuse a whole-file replace that the next merge would undo (5.10).
   */
  async syncsWhenOpened(vaultPath: string): Promise<boolean> {
    if (!this.isEnabled()) return false;
    const s = this.requireStarted();
    const loc = await resolveVaultLocation(requireString(vaultPath, 'vault path'), { host: s.sessionHost, config: s.identity.config });
    return loc.shared;
  }

  // ---------- Open, lock, quit ----------

  /**
   * Replaces the body of all nine personal unlock paths. Errors keep openPersonalVault's
   * messages; a lock or quit during the open ends it with OPEN_CANCELLED_MESSAGE.
   */
  async openPersonalVault(req: PersonalOpenRequest): Promise<PersonalOpenOutcome> {
    const s = this.requireStarted();
    // Refused before the try: the finally below would answer the running open's waits.
    if (this.vaults.isOpening()) throw new Error(OPEN_IN_PROGRESS_MESSAGE);
    const vaultPath = requireString(req.path, 'vault path');
    // A soft-locked vault opens again into its own object; any other file into a new one.
    const current = this.vaults.forPath(vaultPath);
    if (current !== null && !current.runtime.isSoftLocked()) throw new Error(VAULT_ALREADY_OPEN_MESSAGE);
    const vault = current?.vault ?? this.deps.createVault(vaultPath);
    const input: OpenPersonalVaultInput = {
      path: vaultPath,
      password: req.password,
      previousPassword: req.previousPassword ?? null,
      source: req.source,
      takeover: req.takeover === true,
      create: req.create === true,
      recoverWorkingCopy: req.recoverWorkingCopy === true,
    };
    const openDeps: OpenDeps = {
      host: { ...s.sessionHost, access: this.deps.accessFor(vault) },
      config: s.identity.config,
      progress: this.progress(),
      incarnations: s.identity.incarnations,
      tickets: this.tickets,
      collaborators: devLimitCollaborators(s.devLimit),
      ignoreOwnerTag: s.ignoreOwnerTag,
      isOpenHere: (lineageId) => this.vaults.isHeldOpen(lineageId),
    };
    try {
      const held = await this.vaults.open(vault, input.path, () => (this.isEnabled() ? openPersonalVault(input, openDeps) : openInPlace(input, openDeps)));
      const opened = held.opened;
      if (opened.replica !== null) held.vault.setKeyRing?.(ringKeysOf(opened.replica));
      this.followBinding(held);
      this.facts.tell(openFacts.opened(vaultPath, opened));
      return { lineageId: opened.lineageId, shared: opened.shared, engine: opened.engine !== null, firstCyclePending: opened.firstCyclePending };
    } catch (err) {
      const refused = openFacts.refused(vaultPath, err);
      if (refused !== null) this.facts.tell(refused);
      throw err;
    } finally {
      this.releaseContinueWaiters();
    }
  }

  /**
   * 6.4 lock of one open vault, by lineage id: final cycle (3 s), presence closed, release, W
   * closed (ConduitVault.lock); a displaced save in progress is awaited. Other open vaults stay open.
   */
  async lockVault(lineageId: string): Promise<void> {
    await this.vaults.lock(lineageId);
    this.logger.info(`${SYNC_LOG_PREFIX} vault locked`);
  }

  /** Cancels the unlock in progress (the startup screen's Cancel); open vaults stay open. */
  async cancelOpening(): Promise<void> {
    await this.vaults.cancelOpening();
  }

  /** Every open vault, and an open in progress. */
  async lockAll(): Promise<void> {
    this.tickets.clear();
    await this.vaults.lockAll();
    this.logger.info(`${SYNC_LOG_PREFIX} every vault locked`);
  }

  /**
   * 6.4 before-quit: the same flush and release for every open vault, never longer than
   * QUIT_FLUSH_CAP_MS in all. The focus tracker stays armed: a failed update install keeps the
   * app running.
   */
  async quit(): Promise<void> {
    this.tickets.clear();
    const res = await this.vaults.quit(QUIT_FLUSH_CAP_MS);
    if (res === 'cap') this.logger.warn(`${SYNC_LOG_PREFIX} quit flush hit its cap; unsynced changes publish at the next unlock, unreleased leases expire`);
  }

  /** Any vault opening, closing, open or soft-locked: a lock must run and before-quit must flush. */
  hasSession(): boolean {
    return this.vaults.isBusy();
  }


  isOpening(): boolean {
    return this.vaults.isOpening();
  }

  /** Every open or soft-locked personal vault, in the order opened, with its file as it is now. */
  heldVaults(): readonly { readonly lineageId: string; readonly vault: PersonalVaultObject; readonly path: string }[] {
    return this.vaults.list().map((h) => ({ lineageId: h.lineageId, vault: h.vault, path: this.pathOf(h) }));
  }

  /** The open or soft-locked vault of this file, if any. */
  heldForPath(vaultPath: string): { readonly lineageId: string; readonly vault: PersonalVaultObject; readonly path: string } | null {
    const target = path.resolve(vaultPath);
    return this.heldVaults().find((h) => h.path === target) ?? null;
  }

  /** Signed out while vaults are open: release every lease; owner claims apply from now on. */
  async signedOut(): Promise<void> {
    this.tickets.clear();
    await Promise.all(this.vaults.list().map((h) => h.opened.runtime.signedOut()));
  }

  // ---------- One open vault, by lineage id ----------

  /** The engine runs for this open vault: backups snapshot W; no file watcher or reloadFromDisk. */
  isEngineManaged(lineageId: string): boolean {
    const o = this.openedOf(lineageId);
    return o !== null && !o.runtime.isSoftLocked() && o.engine !== null;
  }

  private openedOf(lineageId: string): OpenedPersonalVault | null {
    return this.vaults.get(lineageId)?.opened ?? null;
  }

  /** The open engine-managed vault, or a user-facing error. */
  engineVault(lineageId: string): EngineVault {
    const o = this.openedOf(lineageId);
    if (o === null || o.engine === null || o.replica === null || o.runtime.isSoftLocked()) throw new Error(SYNC_NOT_RUNNING_MESSAGE);
    return { replica: o.replica, engine: o.engine };
  }

  /** The device-session runtime of an open or soft-locked vault, or a user-facing error. */
  runtimeOf(lineageId: string): PersonalVaultRuntime {
    const o = this.openedOf(lineageId);
    if (o === null) throw new Error(SYNC_NOT_RUNNING_MESSAGE);
    return o.runtime;
  }

  private deviceLimit(o: OpenedPersonalVault): Dto.DeviceLimit {
    const forced = this.started?.devLimit ?? null;
    if (forced !== null) return { limit: forced, source: 'dev-override' };
    const e = o.runtime.effectiveLimit();
    return { limit: e.limit, source: e.source };
  }

  /** The sync state of one open vault; with none named, or one not open, the state of no vault. */
  async getState(lineageId: string | null): Promise<Dto.SyncStateResponse> {
    const s = this.requireStarted();
    const held = lineageId === null ? null : this.vaults.get(lineageId);
    const o = held?.opened ?? null;
    const soft = o?.runtime.isSoftLocked() ?? false;
    const live = o !== null && !soft && o.engine !== null && o.replica !== null ? { engine: o.engine, replica: o.replica } : null;
    return {
      enabled: this.isEnabled(),
      killSwitch: s.syncHost.flags.personalSyncPaused(),
      vault: held === null ? null : this.vaultInfo(held, live !== null),
      status: live?.engine.parts().status.snapshot() ?? null,
      deviceLimit: o === null ? null : this.deviceLimit(o),
      sideFiles: live === null ? [] : sideFileTuples(live),
      notices: live?.replica.local().notices ?? [],
      pendingVaults: await pendingVaults(s.lookup),
      softLocked: soft,
      ownership: this.ownership(o, soft),
      deviceCap: o?.runtime.ownershipView().deviceCap ?? null,
      ownerCheckSkipped: s.ignoreOwnerTag,
    };
  }

  /** The ownership answer of every held personal vault, for the window's per-vault banners (no file scan). */
  ownershipOfAll(): Dto.VaultOwnershipRow[] {
    this.requireStarted();
    return this.vaults.list().map((held) => {
      const o = held.opened;
      const soft = o.runtime.isSoftLocked();
      return { lineageId: held.lineageId, fileName: path.basename(this.pathOf(held)), path: this.pathOf(held), engine: o.engine !== null && !soft, ownership: this.ownership(o, soft) };
    });
  }

  private ownership(o: OpenedPersonalVault | null, soft: boolean): Dto.VaultOwnership | null {
    if (o === null) return null;
    const signedIn = (this.started?.syncHost.account.userId() ?? null) !== null;
    return ownershipDto(o.runtime.ownershipView(), signedIn, soft);
  }

  /** Sync settings [Release this vault...]: vault_owner_release for one open vault. */
  releaseOwnership(lineageId: string): Promise<Dto.ReleaseOwnershipResult> {
    const o = this.openedOf(lineageId);
    if (o === null || o.runtime.isSoftLocked()) throw new Error(SYNC_NOT_RUNNING_MESSAGE);
    return o.runtime.releaseOwnership();
  }

  /** S4 [Make my own copy]: forks the refused vault with the ticket's key into `targetPath`. */
  makeOwnCopy(ticket: string, targetPath: string): Promise<Dto.ForkResultDto> {
    const s = this.requireStarted();
    return makeOwnCopy(requireString(ticket, 'ticket'), targetPath, {
      tickets: this.tickets,
      machineDir: s.identity.machineDir,
      workDir: path.join(s.identity.syncRoot, 'tmp'),
      host: s.syncHost,
    });
  }

  private vaultInfo(held: Held, engine: boolean): Dto.OpenVaultInfo {
    const p = this.pathOf(held);
    return { lineageId: held.lineageId, path: p, fileName: path.basename(p), shared: held.opened.shared, engine };
  }

  /** MCP entry_info / credential_read has_conflict (7.2) in the open vault of `lineageId`. */
  hasConflictForEntry(entryId: string, lineageId: string): boolean {
    const o = this.openedOf(lineageId);
    if (o === null || o.engine === null || o.replica === null || o.runtime.isSoftLocked()) return false;
    return hasConflict(o.replica.state(), { tbl: TBL.entries, rowId: entryId }, o.replica.implicit());
  }

  // ---------- Waits and session answers ----------

  /** [Open now]: continues the first-open wait of the open in progress (G1), or ends an open vault's stale-file wait. */
  openNow(lineageId: string | null): void {
    if (lineageId === null) {
      if (this.vaults.isOpening()) this.releaseContinueWaiters();
      return;
    }
    this.vaults.get(lineageId)?.opened.runtime.openNow();
  }

  async stopWaiting(deviceId: unknown, lineageId: string): Promise<void> {
    await this.runtimeOf(lineageId).stopWaiting(requireString(deviceId, 'device'));
  }

  /** 6.8 reconnect conflict of the vault that raised it: [Use here instead] or [Lock here]. */
  async answerConflict(choice: ConflictChoice, lineageId: string): Promise<void> {
    await this.runtimeOf(lineageId).answerConflict(choice);
  }

  // ---------- Turning sync off (5.11; support only, no UI) ----------

  /** Takes effect at the next unlock. Turning off is refused while changes exist only on this device. */
  async setEnabled(enabled: unknown): Promise<Dto.SetEnabledResult> {
    if (typeof enabled !== 'boolean') throw new InvalidSyncRequest('enabled');
    const s = this.requireStarted();
    if (!enabled) {
      const pending = (await pendingVaults(s.lookup)).filter((p) => !this.exported.has(p.lineageId));
      const held = this.vaults
        .list()
        .filter((h) => this.isEngineManaged(h.lineageId))
        .reduce((n, h) => n + this.engineVault(h.lineageId).replica.local().heldLegacy.length, 0);
      if (pending.length > 0 || held > 0) return { ok: false, reason: 'pending', pendingVaults: pending, heldChanges: held };
    }
    this.deps.settings.update({ [PERSONAL_SYNC_SETTING]: enabled });
    this.logger.info(`${SYNC_LOG_PREFIX} multi-device sync setting changed`, { enabled });
    return { ok: true, enabled };
  }

  /** [Export unsynced changes]: the open vault's W, or a closed lineage's (sync off). Returns the file. */
  async exportUnsynced(lineageId: unknown): Promise<string> {
    const s = this.requireStarted();
    if (lineageId === undefined || lineageId === null) throw new InvalidSyncRequest('no vault to export');
    const id = requireString(lineageId, 'vault');
    const target = this.isEngineManaged(id) ? await exportOpen(this.engineVault(id)) : await exportClosedLineage(id, s.lookup);
    this.exported.add(id);
    return target;
  }

  // ---------- Hooks for existing flows ----------

  /** vault_change_password on an engine-managed vault (4.8): one W transaction, new epoch. */
  changePassword(lineageId: string, currentPassword: string, newPassword: string, eraseRecentlyDeleted: boolean): Promise<void> {
    return changeEnginePassword(this.engineVault(lineageId), currentPassword, newPassword, eraseRecentlyDeleted);
  }

  /** Cloud and local backups of an engine-managed vault: a VACUUM INTO snapshot of its W at `target`. */
  snapshotForBackup(target: string, lineageId: string): Promise<void> {
    return snapshotEngineVault(this.engineVault(lineageId), target, this.logger);
  }

  /** vault_rename on an engine-managed vault: renames S only and rebinds; returns the new path. */
  async renameShared(lineageId: string, newFileName: string): Promise<string> {
    const sharedPath = await renameEngineShared(this.engineVault(lineageId), newFileName);
    this.movedTo.set(lineageId, sharedPath);
    return sharedPath;
  }

  /** Biometric key lookup before unlock (5.9: keyed by lineage). */
  lineageForPath(vaultPath: string): Promise<string | null> {
    return lineageForPath(vaultPath, this.requireStarted().lookup);
  }

  // ---------- Internals ----------

  private followBinding(held: Held): void {
    const binding = held.opened.engine?.parts().binding;
    if (!binding) return;
    const current = (): string | null => (this.vaults.get(held.lineageId) === held ? this.pathOf(held) : null);
    followSharedPath(binding, current, (change) => {
      this.movedTo.set(held.lineageId, change.to);
      this.logger.info(`${SYNC_LOG_PREFIX} the open vault's shared file moved`, { file: path.basename(change.to) });
      this.deps.onSharedPathChanged?.(change, held.vault);
    }, this.logger);
  }

  /** This vault's part of the device's busy count (the server adds up a device's vaults). */
  private busyShare(vaultKey: string, total: BusyReport): BusyReport {
    const records = this.deps.busyRecords?.() ?? [];
    const vaults = this.heldVaults().map((h) => ({ key: h.lineageId, ref: { kind: 'personal' as const, vaultId: h.lineageId } }));
    return busyShare(vaultKey, total, vaults, records);
  }

  private requireOpening(): PersonalVaultObject {
    const vault = this.vaults.opening();
    if (vault === null) throw new Error(NOT_OPENING_MESSAGE);
    return vault;
  }

  private requireStarted(): Started {
    // A start that failed at launch (disk full, unwritable data folder) is retried, so fixing the
    // cause needs no restart and its real error reaches the unlock screen.
    if (this.started === null) this.start();
    if (this.started === null) throw new Error(`${SYNC_LOG_PREFIX} the sync manager was not started`);
    return this.started;
  }

  private triggerFocus(): void {
    for (const h of this.vaults.list()) {
      if (!h.runtime.isSoftLocked()) h.opened.engine?.trigger('focus');
    }
  }

  private progress(): OpenProgress {
    return {
      waiting: (state: WaitingState | null) => sendToAll(this.deps.windows ?? allWindows, this.logger, OPEN_WAITING_EVENT, { waiting: state }),
      continueRequested: () => new Promise<void>((resolve) => this.continueWaiters.push(resolve)),
      cancelRequested: () => this.vaults.cancelRequested(),
    };
  }

  private releaseContinueWaiters(): void {
    const waiters = this.continueWaiters;
    this.continueWaiters = [];
    for (const resolve of waiters) resolve();
  }
}
