/**
 * Global application state for the Electron main process.
 *
 * Holds references to all service managers and the unified vault.
 */

import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { getDataDir as resolveDataDir } from './env-config.js';
import { ChatStore } from './chat/chat-store.js';
import { ConduitVault } from './vault/vault.js';
import { CLOUD_SYNC_STATE_EVENT, CloudSyncService } from './vault/cloud-sync.js';
import { LOCAL_BACKUP_STATE_EVENT, LocalBackupService } from './vault/local-backup.js';
import { VaultBackupSet, type VaultBackupSlot } from './vault/vault-backup-set.js';
import { TerminalManager } from './terminal/manager.js';
import { WebSessionManager } from './web/manager.js';
import { RdpSessionManager } from './rdp/session.js';
import { VncSessionManager } from './vnc/session.js';
import { readSettings, writeSettings, type AppSettings } from '../ipc/settings.js';
import { AuthService, type AuthState } from './auth/auth-service.js';
import { AppSyncManager, OPEN_IN_PROGRESS_MESSAGE } from './sync/app-sync-manager.js';
import { VAULT_PATH_CHANGED_EVENT, type SharedPathChange } from './sync/app-sync-binding.js';
import { withMovedRecentVault } from '../ipc/recent-vaults.js';
import { withStartupPathMoved } from '../ipc/startup-vault-core.js';
import { VaultAccessProxy } from './vault/vault-access-proxy.js';
import type { LockedReason } from './vault-session/host.js';
import { EngineManager } from './ai/engines/engine-manager.js';
import { ClaudeCodeEngine } from './ai/engines/claude-code-engine.js';
import { CodexEngine } from './ai/engines/codex-engine.js';
import { TeamService } from './team/team-service.js';
import { TeamVaultManager } from './vault/team-vault-manager.js';
import { VaultLockService } from './vault/vault-lock.js';
import { NetworkLockService } from './vault/network-lock.js';
import { McpGatekeeper } from './mcp-gatekeeper.js';
import { CommandExecutor } from './command/executor.js';
import { NetworkVaultWatcher } from './vault/network-watcher.js';
import { ApprovalQueue } from './approval-queue.js';
import { SessionRegistry, isJobRecord, type SessionRecord, type SessionVault } from './session-record.js';
import { sessionsClosedByLock, vaultRefOf } from './vault-lock-scope.js';
import { OpenVaultRegistry } from './open-vaults.js';
import { PersonalOpenVault } from './personal-open-vault.js';

const VAULT_NOT_OPEN_MESSAGE = 'This vault is not open.';

// ---------- types ----------

export interface Session {
  id: string;
  connection_id: string;
  type: string;
  title: string;
  is_connected: boolean;
}

/** One open session, manual or agent-opened (see session-record.ts). */
export type McpConnection = SessionRecord;

type SessionManagers = Pick<AppState, 'mcpConnections' | 'rdpManager' | 'vncManager' | 'webManager' | 'commandExecutor' | 'terminalManager'>;

async function closeOneSession(state: SessionManagers, id: string): Promise<void> {
  switch (state.mcpConnections.get(id)?.connection_type) {
    case 'rdp': return state.rdpManager.remove(id);
    case 'vnc': return state.vncManager.disconnect(id);
    case 'web': return state.webManager.closeSession(id);
    case 'command': return state.commandExecutor.close(id);
    default: return state.terminalManager.close(id);
  }
}

// ---------- AppState ----------

export class AppState {
  sessions: Map<string, Session> = new Map();
  readonly mcpConnections = new SessionRegistry();
  vault: ConduitVault;
  chatStore: ChatStore;
  terminalManager: TerminalManager;
  webManager: WebSessionManager;
  rdpManager: RdpSessionManager;
  vncManager: VncSessionManager;
  engineManager: EngineManager;
  approvalQueue: ApprovalQueue;
  authService: AuthService;
  teamService: TeamService;
  teamVaultManager: TeamVaultManager;
  vaultLock: VaultLockService;
  networkLock: NetworkLockService;
  mcpGatekeeper: McpGatekeeper;
  commandExecutor: CommandExecutor;
  currentVaultPath: string;
  /** Soft lock, open-in-place and create-in-place handlers of each personal vault (installed by the vault IPC module). */
  readonly vaultAccess = new VaultAccessProxy<ConduitVault>();
  /** Personal-vault sync: leases, working copies and the merge engine (team vaults never use it). */
  readonly appSync: AppSyncManager;
  /** Every open vault, personal and team, by vault id, and the one in front. */
  readonly openVaults = new OpenVaultRegistry<ConduitVault>();
  private readonly personalOpenVault = new PersonalOpenVault(this.openVaults, () => this.vault);
  /** The personal vault the chat store follows (the one unlocked last); null when none. */
  chatStoreVault: ConduitVault | null = null;
  /** Each open personal vault's backups: cloud and local backup, file watcher, master password. */
  private readonly backups: VaultBackupSet<ConduitVault, CloudSyncService, LocalBackupService, NetworkVaultWatcher>;

  /** Why the selected personal vault is locked when another device took it over (MCP and IPC errors). */
  get personalLockReason(): LockedReason | null {
    return this.personalOpenVault.lockReason;
  }

  set personalLockReason(reason: LockedReason | null) {
    this.personalOpenVault.lockReason = reason;
  }

  /** The lock reason of one open personal vault (a soft lock of a vault that is not selected). */
  setPersonalLockReasonOf(vault: object, reason: LockedReason | null): void {
    this.personalOpenVault.setReasonOf(vault as ConduitVault, reason);
  }

  /** One vault's backups (made idle when it has none yet). */
  backupSlotOf(vault: ConduitVault): VaultBackupSlot<CloudSyncService, LocalBackupService, NetworkVaultWatcher> {
    return this.backups.slotOf(vault);
  }

  /** Stops one vault's backups; the other open vaults keep theirs. */
  stopBackupsOf(vault: ConduitVault): void {
    this.backups.stop(vault);
  }

  get cloudSync(): CloudSyncService {
    return this.backupSlotOf(this.vault).cloudSync;
  }

  get localBackup(): LocalBackupService {
    return this.backupSlotOf(this.vault).localBackup;
  }

  get vaultWatcher(): NetworkVaultWatcher | null {
    return this.backupSlotOf(this.vault).vaultWatcher;
  }

  set vaultWatcher(watcher: NetworkVaultWatcher | null) {
    this.backupSlotOf(this.vault).vaultWatcher = watcher;
  }

  /** The selected vault's master password, held while it is unlocked (backups encrypt with it). */
  get currentMasterPassword(): string | null {
    return this.backupSlotOf(this.vault).currentMasterPassword;
  }

  set currentMasterPassword(value: string | null) {
    this.backupSlotOf(this.vault).currentMasterPassword = value;
  }

  private createBackups(): VaultBackupSet<ConduitVault, CloudSyncService, LocalBackupService, NetworkVaultWatcher> {
    return new VaultBackupSet(
      (vault) => ({
        cloudSync: new CloudSyncService(this.authService, (s) => this.sendBackupState(vault, CLOUD_SYNC_STATE_EVENT, s)),
        localBackup: new LocalBackupService((s) => this.sendBackupState(vault, LOCAL_BACKUP_STATE_EVENT, s)),
      }),
      (vault) => vault === this.vault || this.appSync.heldVaults().some((h) => h.vault === vault),
    );
  }

  /** The window shows the selected vault's backups only. */
  private sendBackupState(vault: ConduitVault, channel: string, payload: unknown): void {
    if (vault !== this.vault) return;
    this.getMainWindow()?.webContents.send(channel, payload);
  }

  /** The vault in front changed: the window gets the selected vault's backup state. */
  private publishBackupStates(): void {
    const win = this.getMainWindow();
    if (win === null) return;
    win.webContents.send(CLOUD_SYNC_STATE_EVENT, this.cloudSync.getState());
    win.webContents.send(LOCAL_BACKUP_STATE_EVENT, this.localBackup.getState());
  }

  private static instance: AppState | null = null;
  private _mainWindow: BrowserWindow | null = null;

  /** Set the main window reference. Must be called after window creation. */
  setMainWindow(win: BrowserWindow): void {
    this._mainWindow = win;
    win.on('closed', () => { this._mainWindow = null; });
  }

  /** Get the main window (not the overlay or picker windows). */
  getMainWindow(): BrowserWindow | null {
    if (this._mainWindow && !this._mainWindow.isDestroyed()) return this._mainWindow;
    return null;
  }

  private constructor() {
    const getMainWindow = () => this.getMainWindow();

    // Use last vault path from settings if it exists on disk
    let vaultPath = this.getDefaultVaultPath();
    try {
      const settings = readSettings();
      if (settings.last_vault_path) {
        if (fs.existsSync(settings.last_vault_path)) {
          vaultPath = settings.last_vault_path;
        } else {
          console.warn('[Conduit] Last vault path not found on disk:', settings.last_vault_path);
        }
      }
    } catch (err) {
      console.error('[Conduit] Failed to read settings for vault path:', err);
    }

    this.currentVaultPath = vaultPath;
    this.vault = new ConduitVault(this.currentVaultPath);
    this.chatStore = new ChatStore(path.join(this.getDataDir(), 'conduit-chat.db'));
    this.terminalManager = new TerminalManager(getMainWindow);
    this.webManager = new WebSessionManager(getMainWindow);
    this.rdpManager = new RdpSessionManager();
    this.vncManager = new VncSessionManager();
    this.engineManager = new EngineManager();
    this.approvalQueue = new ApprovalQueue();
    this.authService = new AuthService();
    this.teamService = new TeamService(this.authService);
    this.teamVaultManager = new TeamVaultManager(this.authService, this.openVaults);
    this.vaultLock = new VaultLockService(this.authService);
    this.teamVaultManager.setVaultLockService(this.vaultLock);
    this.networkLock = new NetworkLockService();
    this.mcpGatekeeper = new McpGatekeeper();
    this.commandExecutor = new CommandExecutor();
    this.backups = this.createBackups();

    // Register engine adapters
    this.engineManager.register(new ClaudeCodeEngine(this.engineManager));
    this.engineManager.register(new CodexEngine(this.engineManager));

    // Wire MCP gatekeeper to auth state changes
    this.authService.onStateChange((authState) => {
      this.mcpGatekeeper.evaluateAccess(authState);
    });

    this.appSync = this.createAppSync();
    this.watchSignOut();
    this.openVaults.onChange(() => {
      this.keepSelectedInFront();
      this.publishBackupStates();
    });

    // Ensure data directory exists
    const dataDir = this.getDataDir();
    fs.mkdirSync(dataDir, { recursive: true });
  }

  /** No IO until start() (main.ts, after app ready). */
  private createAppSync(): AppSyncManager {
    return new AppSyncManager({
      isPackaged: app.isPackaged,
      appVersion: app.getVersion(),
      dataDir: this.getDataDir(),
      home: os.homedir(),
      env: process.env,
      vault: () => this.vault,
      auth: this.authService,
      settings: {
        read: () => readSettings() as unknown as Record<string, unknown>,
        update: (patch) => writeSettings({ ...readSettings(), ...patch } as AppSettings),
      },
      busy: {
        terminals: () => this.terminalManager.countSessions().connections,
        rdp: () => this.rdpManager.list().length,
        vnc: () => this.vncManager.list().length,
        web: () => this.webManager.listSessions().length,
        commands: () => this.commandExecutor.runningCount(),
        agentJobs: () => this.engineManager.runningTurns() + this.terminalManager.countSessions().agents,
        mcpJobs: () => this.mcpConnections.jobCount(),
      },
      busyRecords: () => [...this.mcpConnections.values()].map((r) => ({ vault: r.origin.vault, job: isJobRecord(r) })),
      accessFor: (vault) => this.vaultAccess.for(vault as ConduitVault),
      onSharedPathChanged: (change, vault) => this.followSharedFile(change, vault as ConduitVault),
      onHeldChanged: (lineageId, held) => {
        if (held === null) this.personalOpenVault.closed(lineageId);
        else this.personalOpenVault.opened(lineageId, held.vault as ConduitVault);
      },
    });
  }

  /** The sync engine moved an open vault to another file (spec 5.9): that vault and settings follow, and the renderer when it is selected. */
  private followSharedFile({ from, to }: SharedPathChange, vault: ConduitVault): void {
    vault.rebindSharedPath(to);
    try {
      writeSettings(withStartupPathMoved(withMovedRecentVault(readSettings(), from, to), from, to));
    } catch (err) {
      console.error('[vault] could not record the moved vault file in settings', { name: err instanceof Error ? err.name : 'Error' });
    }
    if (vault !== this.vault) return;
    this.currentVaultPath = to;
    const win = this.getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(VAULT_PATH_CHANGED_EVENT, { path: to });
  }

  /**
   * Signed in -> signed out while a vault is open: owner claims apply. auth_sign_out already
   * released the lease before signing out; the runtime runs that release once, so this call only
   * covers forced sign-outs (MFA required, suspension) and refreshes the badge.
   */
  private watchSignOut(): void {
    let previousUserId = this.authService.getAuthState().user?.id ?? null;
    this.authService.onStateChange((authState: AuthState) => {
      const userId = authState.user?.id ?? null;
      if (previousUserId !== null && userId === null) {
        this.appSync.signedOut().catch((err: unknown) => {
          console.error('[vault-session] sign-out release failed', { name: err instanceof Error ? err.name : 'Error' });
        });
      }
      previousUserId = userId;
    });
  }

  /** Singleton accessor */
  static getInstance(): AppState {
    if (!AppState.instance) {
      AppState.instance = new AppState();
    }
    return AppState.instance;
  }

  /** Path to the app's persistent data directory */
  getDataDir(): string {
    return resolveDataDir();
  }

  /** Path to the default vault file */
  getDefaultVaultPath(): string {
    return path.join(this.getDataDir(), 'default.conduit');
  }

  /**
   * Get the currently active vault.
   * Returns the team vault if one is open, otherwise the personal vault.
   */
  getActiveVault(): ConduitVault {
    return this.teamVaultManager.getActiveVault() ?? this.vault;
  }

  /** Close all active sessions across every session manager. */
  async closeAllSessions(): Promise<void> {
    this.terminalManager.dispose();
    await this.rdpManager.closeAll();
    this.vncManager.disconnectAll();
    this.webManager.destroyAll();
    this.commandExecutor.closeAll();
    this.mcpConnections.clear();
    this.sessions.clear();
  }

  /** Close the sessions a lock of `locked` ends; every session once no other vault is open. */
  async closeSessionsOf(locked: readonly SessionVault[]): Promise<void> {
    const stillOpen = this.openVaults.list().map(vaultRefOf);
    const scope = sessionsClosedByLock(this.mcpConnections.values(), locked, stillOpen);
    if (scope.closeEverything) return this.closeAllSessions();
    await this.closeSessions(scope.sessionIds);
  }

  /** Closes each session in its own manager; one that fails to close keeps its record. */
  async closeSessions(sessionIds: readonly string[]): Promise<void> {
    const failed: unknown[] = [];
    for (const id of sessionIds) {
      try {
        await closeOneSession(this, id);
        this.mcpConnections.delete(id);
      } catch (err) {
        failed.push(err);
      }
    }
    if (failed.length > 0) throw new AggregateError(failed, `${failed.length} session(s) did not close`);
  }

  /**
   * Selects a personal vault file. An open vault of that file comes to front; any other file is
   * selected locked (its unlock screen is in front) and every open vault stays open. Refused while
   * an unlock is running: it opens into the selected vault.
   */
  switchVault(filePath: string): void {
    if (this.appSync.isOpening()) throw new Error(OPEN_IN_PROGRESS_MESSAGE);
    const held = this.appSync.heldForPath(filePath);
    if (held !== null) {
      this.vault = held.vault as ConduitVault;
      this.currentVaultPath = held.path;
      this.openVaults.activate(held.lineageId);
      return;
    }
    if (this.appSync.heldVaults().every((h) => h.vault !== this.vault)) this.vault.lock();
    this.currentVaultPath = filePath;
    this.vault = new ConduitVault(filePath);
    this.openVaults.activate(null);
  }

  /** The vault in front closed: the selected personal vault, when it is still open, is shown again. */
  private keepSelectedInFront(): void {
    if (this.openVaults.activeId() !== null) return;
    const selected = this.openVaults.list('personal').find((o) => o.vault === this.vault);
    if (selected !== undefined) this.openVaults.activate(selected.id);
  }

  /** Brings an open vault to front; a personal one becomes the selected vault. */
  selectOpenVault(id: string): void {
    const open = this.openVaults.get(id);
    if (open === null) throw new Error(VAULT_NOT_OPEN_MESSAGE);
    if (open.kind === 'personal') {
      const held = this.appSync.heldVaults().find((h) => h.lineageId === id);
      if (held === undefined) throw new Error(VAULT_NOT_OPEN_MESSAGE);
      this.vault = held.vault as ConduitVault;
      this.currentVaultPath = held.path;
    }
    this.openVaults.activate(id);
  }

  /** Check if legacy vault files exist (for migration) */
  hasLegacyVault(): boolean {
    const dataDir = this.getDataDir();
    return fs.existsSync(path.join(dataDir, 'vault.db')) &&
           fs.existsSync(path.join(dataDir, 'vault.salt'));
  }

  /** Path to legacy connections JSON (for migration) */
  getLegacyConnectionsPath(): string {
    return path.join(this.getDataDir(), 'connections.json');
  }
}
