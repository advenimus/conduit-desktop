/**
 * Global application state for the Electron main process.
 *
 * Holds references to all service managers and every open vault (openVaults). Each vault is
 * named where it is used; the vault in front is only what the window shows.
 */

import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { getDataDir as resolveDataDir } from './env-config.js';
import { ConduitVault } from './vault/vault.js';
import { CLOUD_SYNC_STATE_EVENT, CloudSyncService } from './vault/cloud-sync.js';
import { LOCAL_BACKUP_STATE_EVENT, LocalBackupService } from './vault/local-backup.js';
import { VaultBackupSet, type VaultBackupSlot } from './vault/vault-backup-set.js';
import { TerminalManager } from './terminal/manager.js';
import { WebSessionManager } from './web/manager.js';
import { createSessionHost } from './web/session-host-window.js';
import { RdpSessionManager } from './rdp/session.js';
import { VncSessionManager } from './vnc/session.js';
import { readSettings, writeSettings, type AppSettings } from '../ipc/settings.js';
import { AuthService } from './auth/auth-service.js';
import { AppSyncManager } from './sync/app-sync-manager.js';
import { VAULT_PATH_CHANGED_EVENT, type SharedPathChange } from './sync/app-sync-binding.js';
import { recordVaultFileMoved } from '../ipc/vault-file-moved.js';
import { VaultAccessProxy } from './vault/vault-access-proxy.js';
import type { LockedReason } from './vault-session/host.js';
import { McpServerPath } from './ai/mcp-server-path.js';
import { appCodexChats } from './ai/codex/app-codex-chats.js';
import { codexChatFactory, codexChatResumer } from './chats/codex-chat-factory.js';
import { ChatHost } from './chats/chat-host.js';
import { savedWaiting } from './chats/chat-queue-file.js';
import { chatApprovals } from './chats/chat-approvals.js';
import type { DeniedChatCall } from './chats/chat-tool-approval.js';
import { chatDenialRecord } from './action-log/chat-denial.js';
import { writeAction } from './action-log/action-sink.js';
import { chatReaches } from './chats/chat-reach.js';
import { chatVaultActs } from './chats/chat-vault-acts.js';
import { appVaultLockPause, isVaultOpenIn } from './chats/app-vault-lock-pause.js';
import { pauseChatsUsing } from './chats/vault-lock-pause.js';
import { onVaultsLocking } from '../ipc/vault-events.js';
import { claudeChatFactory, claudeChatResumer } from './chats/claude-chat-factory.js';
import { askAgain } from './chats/restart-question.js';
import { restartAnswers } from './chats/restart-answers.js';
import { callAsksItself, describeToolCall } from '../ipc-server/tool-call-question.js';
import { CHAT_EVENT_CHANNEL, CHAT_QUEUE_CHANNEL, type WaitingListEnvelope } from './chats/chat-events.js';
import { chatRecorder, type ChatRecorder } from './chats/chat-recorder.js';
import { chatMemories } from './memory/memory-store.js';
import { appMemoryPorts } from './memory/app-memory.js';
import { appTeamMemory } from '../ipc/team-memory-reader.js';
import { appMemoryUses } from './memory/app-memory-uses.js';
import { settingsMemoryHome, settingsUseMemory } from './memory/app-memory-home.js';
import { appSavedChatsTap, openVaultsScrub } from './chats/app-saved-chats.js';
import { savedResume } from './chats/saved-resume.js';
import { appChatNamer } from './chats/app-chat-namer.js';
import { randomUUID } from 'node:crypto';
import { TeamService } from './team/team-service.js';
import { TeamVaultManager } from './vault/team-vault-manager.js';
import { VaultLockService } from './vault/vault-lock.js';
import { NetworkLockService } from './vault/network-lock.js';
import { McpGatekeeper } from './mcp-gatekeeper.js';
import { CommandExecutor } from './command/executor.js';
import { NetworkVaultWatcher } from './vault/network-watcher.js';
import { ApprovalQueue } from './approval-queue.js';
import { DestinationPins, filePinStorage } from './secrets/destination-pin.js';
import { HostTrust } from './host-trust/host-trust.js';
import { KnownHostsStore } from './host-trust/known-hosts.js';
import { TrustPromptManager } from './host-trust/trust-prompts.js';
import { SessionRegistry, isJobRecord, type SessionRecord, type SessionVault } from './session-record.js';
import { sessionsClosedByLock, vaultRefOf } from './vault-lock-scope.js';
import { SESSION_CLOSED_EVENT } from './session-closed-event.js';
import { followSessionEnds } from './session-ends.js';
import { SessionDrivers } from './session-drivers.js';
import { ChatSessionIdle } from './chat-session-idle.js';
import { endChatSessions } from './chat-sessions-end.js';
import type { ChatEventEnvelope } from './chats/chat-events.js';
import { OpenVaultRegistry } from './open-vaults.js';
import { PersonalOpenVault } from './personal-open-vault.js';
import { lockWhenAccountEnds } from '../ipc/sign-out-lock.js';
import { MainWindowRef } from './main-window.js';
import type { ScheduledRequestDeps } from '../ipc-server/handlers/scheduled.js';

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
  /** Who drives each open session: its agent, or the user after Take over. */
  readonly sessionDrivers = new SessionDrivers(this.mcpConnections);
  /** Closes a chat's sessions once its agent is done and nobody touched them for a while. */
  readonly chatSessionIdle = new ChatSessionIdle({
    records: this.mcpConnections,
    drivers: this.sessionDrivers,
    close: (sessionId) => {
      this.closeSessions([sessionId]).catch((err) => console.error('[sessions] an idle chat session did not close', err));
    },
  });
  terminalManager: TerminalManager;
  webManager: WebSessionManager;
  rdpManager: RdpSessionManager;
  vncManager: VncSessionManager;
  mcpServerPath: McpServerPath;
  /** Native chats with the user's own Claude Code (and, later, Codex). */
  chatHost: ChatHost;
  /** Saves what each chat publishes; flushed before quit. */
  chatRecorder: ChatRecorder;
  private readonly chatWorkListeners = new Set<() => void>();
  /** The app's scheduled chats, for agents on the socket; null until the scheduler is made. */
  scheduledChats: ScheduledRequestDeps['scheduler'] = null;
  approvalQueue: ApprovalQueue;
  /** The user's questions about SSH host keys and RDP certificates this device has not trusted yet. */
  hostTrustPrompts: TrustPromptManager;
  hostTrust: HostTrust;
  authService: AuthService;
  teamService: TeamService;
  teamVaultManager: TeamVaultManager;
  vaultLock: VaultLockService;
  networkLock: NetworkLockService;
  mcpGatekeeper: McpGatekeeper;
  commandExecutor: CommandExecutor;
  /** Soft lock, open-in-place and create-in-place handlers of each personal vault (installed by the vault IPC module). */
  readonly vaultAccess = new VaultAccessProxy<ConduitVault>();
  /** Personal-vault sync: leases, working copies and the merge engine (team vaults never use it). */
  readonly appSync: AppSyncManager;
  /** Every open vault, personal and team, by vault id, and the one in front. */
  readonly openVaults = new OpenVaultRegistry<ConduitVault>();
  /** Where each entry's secrets may be typed without asking, as the user accepted it on this device. */
  readonly destinationPins = new DestinationPins(filePinStorage(() => this.getDataDir()));
  private readonly personalOpenVault = new PersonalOpenVault(this.openVaults);
  /** Vaults brought to front, oldest first: when the one in front closes, the one before it comes back. */
  private frontHistory: string[] = [];
  private lastFront: string | null = null;
  /** Each open personal vault's backups: cloud and local backup, file watcher, master password. */
  private readonly backups: VaultBackupSet<ConduitVault, CloudSyncService, LocalBackupService, NetworkVaultWatcher>;
  /** Backup services of no vault: account-wide cloud queries, reading a backup file to restore, and the off state of a vault with none. */
  readonly backupAccount: { readonly cloudSync: CloudSyncService; readonly localBackup: LocalBackupService };

  /** The lock reason of one open personal vault (another device took it over). */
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

  private createBackups(): VaultBackupSet<ConduitVault, CloudSyncService, LocalBackupService, NetworkVaultWatcher> {
    return new VaultBackupSet(
      (vault) => ({
        cloudSync: new CloudSyncService(this.authService, (s) => this.sendBackupState(vault, CLOUD_SYNC_STATE_EVENT, s)),
        localBackup: new LocalBackupService((s) => this.sendBackupState(vault, LOCAL_BACKUP_STATE_EVENT, s)),
      }),
      (vault) => this.appSync.heldVaults().some((h) => h.vault === vault),
    );
  }

  /** The personal vault in front of the window, if one is. */
  frontPersonalVault(): ConduitVault | null {
    const id = this.openVaults.activeId();
    const front = id === null ? null : this.openVaults.get(id);
    return front?.kind === 'personal' ? front.vault : null;
  }

  /** The window shows the backups of the personal vault in front only. */
  private sendBackupState(vault: ConduitVault, channel: string, payload: unknown): void {
    if (vault !== this.frontPersonalVault()) return;
    this.getMainWindow()?.webContents.send(channel, payload);
  }

  /** The vault in front changed: the window gets its backup state, when it is a personal vault. */
  private publishBackupStates(): void {
    const win = this.getMainWindow();
    const front = this.frontPersonalVault();
    if (win === null || front === null) return;
    const slot = this.backupSlotOf(front);
    win.webContents.send(CLOUD_SYNC_STATE_EVENT, slot.cloudSync.getState());
    win.webContents.send(LOCAL_BACKUP_STATE_EVENT, slot.localBackup.getState());
  }

  private static instance: AppState | null = null;
  readonly mainWindow = new MainWindowRef<BrowserWindow>();

  setMainWindow(win: BrowserWindow): void {
    this.mainWindow.set(win);
  }

  /** The main window (never the overlay, picker or any other window). */
  getMainWindow(): BrowserWindow | null {
    return this.mainWindow.get();
  }

  private constructor() {
    const getMainWindow = () => this.getMainWindow();

    const agentDrives = (sessionId: string) => this.sessionDrivers.driverOf(sessionId) === 'agent';
    this.terminalManager = new TerminalManager(getMainWindow, agentDrives);
    this.webManager = new WebSessionManager(getMainWindow, createSessionHost(), (sessionId) => !agentDrives(sessionId));
    this.rdpManager = new RdpSessionManager(getMainWindow);
    this.vncManager = new VncSessionManager(getMainWindow);
    this.mcpServerPath = new McpServerPath();
    this.approvalQueue = new ApprovalQueue();
    this.hostTrustPrompts = new TrustPromptManager();
    this.hostTrust = new HostTrust(new KnownHostsStore(() => path.join(this.getDataDir(), 'known-hosts.json')), this.hostTrustPrompts);
    this.authService = new AuthService();
    this.teamService = new TeamService(this.authService);
    this.teamVaultManager = new TeamVaultManager(this.authService, this.openVaults);
    this.vaultLock = new VaultLockService(this.authService);
    this.teamVaultManager.setVaultLockService(this.vaultLock);
    this.networkLock = new NetworkLockService();
    this.mcpGatekeeper = new McpGatekeeper();
    this.commandExecutor = new CommandExecutor();
    this.backups = this.createBackups();
    this.backupAccount = { cloudSync: new CloudSyncService(this.authService, () => {}), localBackup: new LocalBackupService(() => {}) };
    followSessionEnds(this.mcpConnections, [this.terminalManager, this.rdpManager, this.vncManager, this.webManager, this.commandExecutor]);

    // What a chat's questions say about a tool call, within the chat's vault reach, and the queue they wait in.
    const chatToolApprovals = (chatId: string) => ({
      describe: (tool: string, input: Record<string, unknown>) => describeToolCall(tool, input, this, chatReaches.of(chatId), { id: chatId }),
      asksItself: callAsksItself,
      queue: this.approvalQueue,
      logDenied: (call: DeniedChatCall) =>
        writeAction(chatDenialRecord(call, {
          id: randomUUID(),
          at: Date.now(),
          userId: this.authService.getAuthState().user?.id ?? null,
          vaultKind: this.teamVaultManager.vaultOf(call.vault.id) ? 'team' : 'personal',
          scrub: () => openVaultsScrub(this.openVaults),
        })),
    });

    const codexChats = appCodexChats(this.mcpServerPath, chatToolApprovals);
    const recorder = (this.chatRecorder = chatRecorder({
      store: () => appSavedChatsTap().store,
      ownerId: () => this.authService.getAuthState().user?.id ?? null,
      scrub: () => openVaultsScrub(this.openVaults),
      now: () => Date.now(),
    }));
    const namer = appChatNamer(() => openVaultsScrub(this.openVaults));
    const claudeChats = {
      mcpServerPath: () => this.mcpServerPath.get(),
      dataDir: () => this.getDataDir(),
      approvals: chatToolApprovals,
    };
    this.chatHost = new ChatHost(
      {
        claude: claudeChatFactory(claudeChats),
        codex: codexChatFactory(codexChats),
      },
      (envelope) => {
        const seq = recorder.record(envelope);
        this.followChatAgent(envelope);
        const win = getMainWindow();
        if (win && !win.isDestroyed()) win.webContents.send(CHAT_EVENT_CHANNEL, { chatId: envelope.chatId, event: envelope.event, seq });
      },
      randomUUID,
      (chatId, provider) => {
        recorder.started(chatId, provider);
        namer.started(chatId, provider);
      },
      { claude: claudeChatResumer(claudeChats), codex: codexChatResumer(codexChats) },
      {
        now: () => Date.now(),
        // A session the user took over is theirs now, so a rewind leaves it open.
        closeSessions: (ids) => this.closeSessions(ids.filter((id) => this.mcpConnections.get(id) !== undefined && !this.sessionDrivers.isTakenOver(id))),
        reaches: chatReaches,
        isVaultOpen: (vaultId) => isVaultOpenIn(this.openVaults, vaultId),
        memories: (chatId) => chatMemories(appMemoryPorts(this.openVaults, chatReaches.of(chatId), settingsMemoryHome, appMemoryUses(), appTeamMemory())),
        memoryOn: settingsUseMemory,
        workChanged: () => this.chatWorkChanged(),
        waiting: savedWaiting({ store: () => appSavedChatsTap().store, scrub: () => openVaultsScrub(this.openVaults) }),
        reopen: (chatId) => savedResume(appSavedChatsTap().store, chatId, this.authService.getAuthState().user?.id ?? null),
        ended: (chatId) => {
          namer.ended(chatId);
          chatVaultActs.end(chatId);
          this.chatWorkChanged();
        },
        // A question asked again is described within the chat's vault reach, as when it was first asked.
        askAgain: (chat, provider, question, emit, stopped) =>
          askAgain(
            { ...chatToolApprovals(chat.id), rules: chatApprovals, restart: restartAnswers, agentName: provider === 'claude' ? 'Claude' : 'Codex' },
            chat,
            question,
            emit,
            stopped,
          ),
      },
      chatApprovals,
    );
    this.chatHost.queue.onChange((chatId, list) => {
      const envelope: WaitingListEnvelope = { chatId, ...list };
      const win = getMainWindow();
      if (win && !win.isDestroyed()) win.webContents.send(CHAT_QUEUE_CHANNEL, envelope);
    });
    // Every lock tells this first, while the vault's sessions are still open: the chats using it pause.
    onVaultsLocking(({ vaults, cause }) => void pauseChatsUsing(appVaultLockPause(this), vaults, cause));

    // Wire MCP gatekeeper to auth state changes
    this.authService.onStateChange((authState) => {
      this.mcpGatekeeper.evaluateAccess(authState);
    });

    this.appSync = this.createAppSync();
    lockWhenAccountEnds(this);
    this.openVaults.onChange(() => {
      this.followFront();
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
      createVault: (vaultPath) => new ConduitVault(vaultPath),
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
        agentJobs: () => this.chatHost.runningTurns() + this.terminalManager.countSessions().agents,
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

  /** The sync engine moved an open vault to another file (spec 5.9): that vault and settings follow, and the window when it shows that vault. */
  private followSharedFile({ from, to }: SharedPathChange, vault: ConduitVault): void {
    vault.rebindSharedPath(to);
    try {
      recordVaultFileMoved(from, to);
    } catch (err) {
      console.error('[vault] could not record the moved vault file in settings', { name: err instanceof Error ? err.name : 'Error' });
    }
    if (vault !== this.frontPersonalVault()) return;
    const win = this.getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(VAULT_PATH_CHANGED_EVENT, { path: to });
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

  /** The vault file the unlock screen shows first: the one last opened when it is still on disk, else the default file. */
  lastVaultFile(): string {
    try {
      const last = readSettings().last_vault_path;
      if (last && fs.existsSync(last)) return last;
      if (last) console.warn('[Conduit] the last vault file is not on disk; showing the default vault file');
    } catch (err) {
      console.error('[Conduit] could not read the last vault file from settings', { name: err instanceof Error ? err.name : 'Error' });
    }
    return this.getDefaultVaultPath();
  }

  /** The open personal vault of a lineage id (open or soft-locked), or null. */
  personalVaultOf(lineageId: string): ConduitVault | null {
    return (this.appSync.heldVaults().find((h) => h.lineageId === lineageId)?.vault as ConduitVault | undefined) ?? null;
  }

  /** Whether each chat's agent is working, which its sessions' idle close waits on. */
  private followChatAgent({ chatId, event }: ChatEventEnvelope): void {
    if (event.type === 'user_message') this.chatSessionIdle.agentWorking(chatId);
    else if (event.type === 'turn_ended' || event.type === 'ended' || event.type === 'paused') this.chatSessionIdle.agentDone(chatId);
    else return;
    this.chatWorkChanged();
  }

  /** Told when a chat starts or stops working, or closes. */
  onChatWorkChanged(listener: () => void): void {
    this.chatWorkListeners.add(listener);
  }

  private chatWorkChanged(): void {
    for (const listener of this.chatWorkListeners) listener();
  }

  /** A chat was archived or deleted: its sessions close, or stay open as manual sessions. */
  async endChatSessions(chatId: string, close: boolean): Promise<void> {
    await this.closeSessions(endChatSessions(this.mcpConnections, this.sessionDrivers, chatId, close));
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
        this.getMainWindow()?.webContents.send(SESSION_CLOSED_EVENT, { sessionId: id });
      } catch (err) {
        failed.push(err);
      }
    }
    if (failed.length > 0) throw new AggregateError(failed, `${failed.length} session(s) did not close`);
  }

  /**
   * Selects a personal vault file for the window: its open vault comes to front; any other file
   * shows its unlock screen (no vault in front). Every open vault stays open.
   */
  selectVaultFile(filePath: string): { readonly filePath: string; readonly open: boolean } {
    const held = this.appSync.heldForPath(filePath);
    this.openVaults.activate(held?.lineageId ?? null);
    return { filePath: held?.path ?? path.resolve(filePath), open: held !== null };
  }

  /** Brings an open vault to front. */
  selectOpenVault(id: string): void {
    if (this.openVaults.get(id) === null) throw new Error(VAULT_NOT_OPEN_MESSAGE);
    this.openVaults.activate(id);
  }

  /** When the vault in front closes, the vault in front before it comes back while it is still open. */
  private followFront(): void {
    const active = this.openVaults.activeId();
    const closedInFront = active === null && this.lastFront !== null && this.openVaults.get(this.lastFront) === null;
    const stillOpen = this.frontHistory.filter((id) => id !== active && this.openVaults.get(id) !== null);
    this.frontHistory = active === null ? stillOpen : [...stillOpen, active];
    this.lastFront = active;
    const back = this.frontHistory[this.frontHistory.length - 1];
    if (closedInFront && back !== undefined) this.openVaults.activate(back);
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
