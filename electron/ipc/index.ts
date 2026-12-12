/**
 * IPC handler registration for Electron main process.
 */

import { AppState } from '../services/state.js';
import { registerAiHandlers } from './ai.js';
import { registerApprovalHandlers } from './approval.js';
import { registerTrayHandlers, trayMayHaveChanged } from './tray.js';
import { registerStartAtLoginHandlers } from './start-at-login.js';
import { systemStartAtLogin } from './tray-system.js';
import { registerWindowActionHandlers } from './window-actions.js';
import { registerEntryHandlers } from './entry.js';
import { registerEntryLoginHandlers } from './entry-login.js';
import { registerEntrySecretHandlers } from './entry-secrets.js';
import { registerSecretHandlers } from './secrets.js';
import { registerKnowledgeHandlers } from './knowledge.js';
import { registerFolderHandlers } from './folder.js';
import { registerRdpHandlers } from './rdp.js';
import { readSettings, registerSettingsHandlers, writeSettings } from './settings.js';
import { registerTerminalHandlers } from './terminal.js';
import { registerUiStateHandlers } from './ui-state.js';
import { registerMenuHandlers } from './menu.js';
import { registerUpdaterHandlers } from './updater.js';
import { registerVaultHandlers } from './vault.js';
import { registerOpenVaultHandlers } from './open-vaults.js';
import { registerVaultCloseHandlers } from './vault-close.js';
import { registerVaultTrustHandlers } from './vault-trust.js';
import { registerTeamTrustHandlers } from './team-trust-ipc.js';
import { registerStartUnlockHandlers } from './start-unlock.js';
import { registerKeyStoreHandlers } from './key-store.js';
import { registerOpenSessionHandlers } from './open-sessions.js';
import { registerVncHandlers } from './vnc.js';
import { registerWebHandlers } from './web.js';
import { registerAuthHandlers } from './auth.js';
import { registerCloudSyncHandlers } from './cloud-sync.js';
import { registerImportHandlers } from './import.js';
import { registerExportImportHandlers } from './export-import.js';
import { registerLocalBackupHandlers } from './local-backup.js';
import { registerEngineHandlers } from './engine.js';
import { registerChatHandlers } from './chats.js';
import { registerMemoryHomeHandlers } from './memory-home.js';
import { registerMemorySettingsHandlers } from './memory-settings.js';
import { registerMemoryNoteHandlers } from './memory-notes.js';
import { registerMemoryOfferHandlers } from './memory-offer.js';
import { appMemoryOfferDeps } from '../ipc-server/handlers/memory.js';
import { appSavedChats } from '../services/chats/app-saved-chats.js';
import { appMemoryPorts } from '../services/memory/app-memory.js';
import { appTeamMemory } from './team-memory-reader.js';
import { settingsMemoryHome, settingsUseMemory } from '../services/memory/app-memory-home.js';
import { appMemoryUses } from '../services/memory/app-memory-uses.js';
import { vaultRolesOf } from '../services/memory/memory-roles.js';
import { registerScheduledHandlers } from './scheduled.js';
import { registerTeamCryptoHandlers } from './team-crypto.js';
import { registerTeamHandlers } from './team.js';
import { registerTeamVaultHandlers } from './team-vault.js';
import { registerSshKeygenHandlers } from './ssh-keygen.js';
import { registerFeedbackHandlers } from './feedback.js';
import { registerCommandHandlers } from './command.js';
import { registerPasswordHistoryHandlers } from './password-history.js';
import { registerAutotypeHandlers } from './autotype.js';
import { registerBiometricHandlers } from './biometric.js';
import { registerStartupVaultHandlers } from './startup-vault.js';
import { registerSyncHandlers } from './sync.js';
import { registerSyncReviewHandlers } from './sync-review.js';
import { registerDashboardHandlers } from './dashboard.js';
import { registerOpenTargetHandlers } from './open-target.js';
import { registerAgentActivityHandlers } from './agent-activity.js';
import { registerPairingHandlers } from './pairing.js';
import { registerRemoteLinks } from './remote-links.js';
import { registerRemotesHandlers } from './remotes.js';

export function registerIpcHandlers(): void {
  const state = AppState.getInstance();

  // ── Entry commands (replaces connection) ──────────────────────────
  registerEntryHandlers();
  registerEntryLoginHandlers();
  registerEntrySecretHandlers();
  registerSecretHandlers();
  registerKnowledgeHandlers();

  // ── Folder commands ───────────────────────────────────────────────
  registerFolderHandlers();

  // ── Terminal commands ────────────────────────────────────────────────
  registerTerminalHandlers();

  // ── Vault + Credential commands ─────────────────────────────────────
  registerVaultHandlers();
  registerOpenVaultHandlers();
  registerVaultCloseHandlers();
  registerVaultTrustHandlers();
  registerStartUnlockHandlers();
  registerKeyStoreHandlers();
  registerOpenSessionHandlers();

  // ── Approval commands ───────────────────────────────────────────────
  registerApprovalHandlers();
  registerTrayHandlers();
  registerStartAtLoginHandlers(systemStartAtLogin(), trayMayHaveChanged);
  registerWindowActionHandlers();
  registerAgentActivityHandlers();
  registerPairingHandlers();

  // ── AI commands ─────────────────────────────────────────────────────
  registerAiHandlers(state);

  // ── RDP commands ────────────────────────────────────────────────────
  registerRdpHandlers();

  // ── VNC commands ────────────────────────────────────────────────────
  registerVncHandlers();

  // ── Web session commands ────────────────────────────────────────────
  registerWebHandlers();

  // ── Settings commands ───────────────────────────────────────────────
  registerSettingsHandlers();

  // ── UI state persistence ─────────────────────────────────────────────
  registerUiStateHandlers();

  // ── Popup context menu ─────────────────────────────────────────────
  registerMenuHandlers();

  // ── Updater commands ────────────────────────────────────────────────
  registerUpdaterHandlers();

  // ── Auth commands ────────────────────────────────────────────────
  registerAuthHandlers();

  // ── Cloud sync commands ────────────────────────────────────────────
  registerCloudSyncHandlers();

  // ── Import commands ───────────────────────────────────────────────
  registerImportHandlers();

  // ── Vault export/import commands ────────────────────────────────
  registerExportImportHandlers();

  // ── Local backup commands ──────────────────────────────────────────
  registerLocalBackupHandlers();

  // ── Personal vault sync and review commands ────────────────────────
  registerSyncHandlers();
  registerSyncReviewHandlers();

  // ── Engine commands (unified AI engine abstraction) ────────────────
  registerEngineHandlers(state);

  // ── Native chats ────────────────────────────────────────────────────
  registerChatHandlers();
  registerMemoryNoteHandlers(() => ({
    saved: appSavedChats(),
    viewerId: () => state.authService.getAuthState().user?.id ?? null,
    ports: () => appMemoryPorts(state.openVaults, null, settingsMemoryHome, appMemoryUses(), appTeamMemory()),
    roles: () => vaultRolesOf(state.openVaults, (id) => state.teamVaultManager.listMembers(id), state.authService.getAuthState().user?.id ?? null),
    note: (chatId, event) => state.chatHost.note(chatId, event),
  }));
  registerMemoryOfferHandlers(() => appMemoryOfferDeps(state));
  registerMemoryHomeHandlers(() => ({ ports: () => appMemoryPorts(state.openVaults, null, settingsMemoryHome, appMemoryUses(), appTeamMemory()) }));
  registerMemorySettingsHandlers(() => ({
    ports: () => appMemoryPorts(state.openVaults, null, settingsMemoryHome, appMemoryUses(), appTeamMemory()),
    openVaults: state.openVaults,
    roles: () => vaultRolesOf(state.openVaults, (id) => state.teamVaultManager.listMembers(id), state.authService.getAuthState().user?.id ?? null),
    useMemory: { get: settingsUseMemory, set: (on) => writeSettings({ ...readSettings(), use_memory: on }) },
    chosenHome: { get: () => readSettings().memory_home, set: (home) => writeSettings({ ...readSettings(), memory_home: home }) },
  }));
  registerScheduledHandlers();
  registerRemoteLinks();
  registerRemotesHandlers();

  // ── Team crypto / identity key commands ──────────────────────────
  registerTeamCryptoHandlers();

  // ── Team management commands ────────────────────────────────────
  registerTeamHandlers();
  registerTeamTrustHandlers();

  // ── Team vault commands ───────────────────────────────────────
  registerTeamVaultHandlers();

  // ── SSH key generation commands ─────────────────────────────
  registerSshKeygenHandlers();

  // ── Feedback / bug report commands ───────────────────────────
  registerFeedbackHandlers();

  // ── Command execution commands ──────────────────────────────
  registerCommandHandlers();

  // ── Password history commands ─────────────────────────────
  registerPasswordHistoryHandlers();

  // ── Biometric (Touch ID / Windows Hello) commands ────────
  registerBiometricHandlers();

  // ── Startup vault and automatic unlock ───────────────────
  registerStartupVaultHandlers();

  // ── Global auto-type commands ─────────────────────────────
  registerAutotypeHandlers();

  // ── Home dashboard: connection history, password ages, AI activity, reachability ──
  registerDashboardHandlers();

  // ── Open a link or file path from a terminal in the system app ──
  registerOpenTargetHandlers();
}
