import { create } from "zustand";
import { invoke } from "../lib/electron";
import { vaultInvoke } from "../lib/vaultInvoke";
import type { CredentialMeta, CredentialDto } from "../types/credential";
import { useTeamStore } from "./teamStore";
import { useEntryStore } from "./entryStore";
import { useSessionStore } from "./sessionStore";
import { useLayoutStore } from "./layoutStore";
import { useSyncStore } from "./syncStore";
import { classifyUnlockError, unlockArgs, type UnlockOptions } from "./vault-unlock-errors";
import { failUnlock, showRestorePreview, unlockSucceeded } from "./vault-sync-hooks";
import type { RestoreResult } from "../types/sync";
import { errorText } from "../lib/errorText";
import {
  EMPTY_OPEN_VAULTS,
  closeTeam,
  followReported,
  isOpenVaultsReport,
  isUnreportedId,
  openTeam,
  updateActive,
  type OpenVaultView,
  type OpenVaultsReport,
} from "./open-vault-list";

export const OPEN_VAULTS_CHANGED_EVENT = "open-vaults:changed";
import { derivingSingleVaultFields } from "./open-vaults-middleware";

export type { UnlockOptions } from "./vault-unlock-errors";

export type SoftLockReason = "open_elsewhere" | "not_owner" | "update_required";

/** Why the server refused the last cloud backup upload (plan enforcement S16, S17, S24). */
export type CloudBackupNotice =
  | { readonly kind: "plan" }
  | { readonly kind: "full" }
  | { readonly kind: "vaults-full"; readonly vaults: number | null };

export interface CloudSyncState {
  status: "idle" | "syncing" | "synced" | "error" | "disabled";
  lastSyncedAt: string | null;
  error: string | null;
  enabled: boolean;
  /** Absent from older main processes. */
  notice?: CloudBackupNotice | null;
}

export interface CloudBackupEntry {
  name: string;
  path: string;
  created_at: string;
  size: number;
  vaultId: string;
  vaultName: string;
}

export interface LocalBackupState {
  status: "idle" | "backing-up" | "backed-up" | "error" | "disabled";
  lastBackedUpAt: string | null;
  error: string | null;
  enabled: boolean;
  backupPath: string | null;
  retentionDays: number;
}

export interface LocalBackupEntry {
  name: string;
  fullPath: string;
  created_at: string;
  size: number;
  type: "vault" | "chat";
}

export type TeamSyncStatus = "idle" | "syncing" | "synced" | "error" | "offline" | "disconnected";

export interface TeamSyncState {
  status: TeamSyncStatus;
  lastSyncedAt: string | null;
  error: string | null;
  pendingChanges: number;
}

/** The main process's open vaults, or null when it cannot say. */
async function readOpenVaults(): Promise<OpenVaultsReport | null> {
  try {
    const listed = await invoke<unknown>("open_vaults_list");
    return isOpenVaultsReport(listed) ? listed : null;
  } catch (err) {
    console.error("Failed to list open vaults:", err);
    return null;
  }
}

/**
 * The personal vault the window shows, by the main process's id; null while a team vault or none
 * is in front. Backup, sync and Touch ID screens name this vault in their calls.
 */
export function personalInFront(state: { readonly openVaults: readonly OpenVaultView[]; readonly activeVaultId: string | null }): string | null {
  const front = state.openVaults.find((v) => v.id === state.activeVaultId);
  return front?.kind === "personal" && !isUnreportedId(front.id) ? front.id : null;
}

/** Tabs and layout belong to sessions of open vaults; they are cleared only once no vault is open. */
function clearSessionsIfNothingOpen(openVaults: readonly OpenVaultView[]): void {
  if (openVaults.length > 0) return;
  useSessionStore.getState().clearAll();
  useLayoutStore.getState().resetLayout();
}

/**
 * Follows every change the main process pushes: a vault opened, closed, soft-locked or renamed,
 * or another vault brought to front. Returns the unsubscribe function.
 */
export function watchOpenVaults(): () => void {
  return window.electron.on(OPEN_VAULTS_CHANGED_EVENT, (payload: unknown) => {
    if (isOpenVaultsReport(payload)) useVaultStore.setState(followReported(payload));
  });
}

interface VaultState {
  /** Every open vault, in the order opened. isUnlocked, vaultType, teamVaultId and lockedReason derive from it. */
  openVaults: readonly OpenVaultView[];
  /** The vault today's single-vault screens show. */
  activeVaultId: string | null;
  /** Re-reads the open vaults from the main process. */
  refreshOpenVaults: () => Promise<void>;
  /** Brings an open vault to front: no password, nothing closes. */
  activateVault: (vaultId: string) => Promise<void>;
  refreshPanelLists: () => Promise<void>;
  /** Locks every open vault and stays in the app shell, where each shows as a locked row. */
  lockAllVaults: () => Promise<void>;
  /** Locks one open vault; the others stay open. */
  lockOneVault: (vaultId: string) => Promise<void>;
  /** Locks the vault and stops it opening at start; it shows as a locked row. */
  closeOneVault: (vaultId: string) => Promise<void>;
  /** Some vaults locked in the main process while others stayed open: only the locked ones leave. */
  followLockedVaults: () => Promise<void>;

  isUnlocked: boolean;
  vaultExists: boolean;
  credentials: CredentialMeta[];
  isLoading: boolean;
  error: string | null;
  currentVaultPath: string | null;
  recentVaults: string[];
  /** Team vaults the user removed from the Vaults panel on this computer. */
  hiddenTeamVaults: string[];
  cloudSyncState: CloudSyncState | null;
  cloudVaultExists: boolean | null;
  cloudBackups: CloudBackupEntry[];
  cloudBackupRetentionDays: number | null;
  loadingBackups: boolean;

  // Local backup
  localBackupState: LocalBackupState | null;
  localBackups: LocalBackupEntry[];
  loadingLocalBackups: boolean;

  // Network vault detection
  isNetworkVault: boolean;

  /** Soft lock: open on another device, owned by another account, or an update needed; open connections keep running. */
  lockedReason: SoftLockReason | null;

  // Team vault
  vaultType: "personal" | "team";
  teamVaultId: string | null;
  teamSyncState: TeamSyncState | null;
  syncFailures: number;

  // Startup team vault connect
  autoConnectInProgress: boolean;
  autoConnectError: string | null;

  // Biometric unlock (Touch ID / Windows Hello)
  biometricAvailable: boolean;
  biometricEnabled: boolean;
  biometricUnlockInProgress: boolean;

  // Vault lifecycle
  checkVaultStatus: () => Promise<void>;
  initializeVault: (masterPassword: string) => Promise<void>;
  unlockVault: (masterPassword: string, opts?: UnlockOptions) => Promise<void>;
  lockVault: () => Promise<void>;
  /** Mark vault as locked locally (backend already locked). */
  setLocked: () => void;
  /** Displaced: vault locked, but sessions, tabs and layout stay. */
  setSoftLocked: (reason?: SoftLockReason) => void;

  // Vault management
  createVault: (filePath: string, masterPassword: string) => Promise<void>;
  /** Selects a vault file; true when it is already open and now in front (no unlock needed). */
  openVault: (filePath: string) => Promise<boolean>;
  pickVaultFile: (mode: "open" | "save", defaultName?: string) => Promise<string | null>;

  // Credential actions (legacy compat)
  loadCredentials: () => Promise<void>;
  getCredential: (id: string) => Promise<CredentialDto>;
  createCredential: (params: {
    name: string;
    username?: string;
    password?: string;
    domain?: string;
    privateKey?: string;
    totpSecret?: string | null;
    tags: string[];
    credentialType?: string;
    publicKey?: string;
    fingerprint?: string;
    totpIssuer?: string | null;
    totpLabel?: string | null;
    totpAlgorithm?: string | null;
    totpDigits?: number | null;
    totpPeriod?: number | null;
    sshAuthMethod?: string | null;
  }) => Promise<CredentialMeta>;
  updateCredential: (
    id: string,
    params: {
      name?: string;
      username?: string | null;
      password?: string | null;
      domain?: string | null;
      privateKey?: string | null;
      totpSecret?: string | null;
      tags?: string[];
      credentialType?: string;
      publicKey?: string;
      fingerprint?: string;
      totpIssuer?: string | null;
      totpLabel?: string | null;
      totpAlgorithm?: string | null;
      totpDigits?: number | null;
      totpPeriod?: number | null;
      sshAuthMethod?: string | null;
    }
  ) => Promise<CredentialMeta>;
  deleteCredential: (id: string) => Promise<void>;
  clearError: () => void;

  // Cloud sync
  checkCloudVault: () => Promise<boolean>;
  enableCloudSync: (vaultId?: string | null) => Promise<void>;
  disableCloudSync: (vaultId?: string | null) => Promise<void>;
  syncNow: (vaultId?: string | null) => Promise<void>;
  restoreFromCloud: (masterPassword: string) => Promise<void>;
  deleteCloudVault: (vaultId?: string | null) => Promise<void>;
  setCloudSyncState: (state: CloudSyncState) => void;
  fetchCloudSyncState: (vaultId?: string | null) => Promise<void>;

  // Cloud backup history
  listCloudBackups: () => Promise<void>;
  restoreFromBackup: (storagePath: string, masterPassword: string, vaultName?: string) => Promise<void>;
  getCloudBackupRetention: () => Promise<void>;

  // Local backup
  fetchLocalBackupState: (vaultId?: string | null) => Promise<void>;
  setLocalBackupState: (state: LocalBackupState) => void;
  enableLocalBackup: (backupPath: string, vaultId?: string | null) => Promise<void>;
  disableLocalBackup: (vaultId?: string | null) => Promise<void>;
  localBackupNow: (vaultId?: string | null) => Promise<void>;
  listLocalBackups: (vaultId?: string | null) => Promise<void>;
  deleteLocalBackup: (fullPath: string, vaultId?: string | null) => Promise<void>;
  updateLocalBackupSettings: (opts: { retentionDays?: number }, vaultId?: string | null) => Promise<void>;
  selectLocalBackupFolder: () => Promise<string | null>;

  // Team vault
  openTeamVault: (teamVaultId: string) => Promise<void>;
  closeTeamVault: () => Promise<void>;
  teamSyncNow: () => Promise<void>;
  fetchTeamSyncState: () => Promise<void>;
  setSyncFailures: (count: number) => void;
  setTeamSyncState: (state: TeamSyncState) => void;

  // Recent vaults management
  removeRecentVault: (vaultPath: string) => Promise<void>;

  // Startup team vault connect
  setAutoConnectInProgress: (inProgress: boolean) => void;
  setAutoConnectError: (error: string | null) => void;

  // Biometric unlock
  checkBiometric: () => Promise<void>;
  enableBiometric: () => Promise<void>;
  disableBiometric: () => Promise<void>;
  biometricUnlock: (opts?: UnlockOptions) => Promise<void>;
}

export const useVaultStore = create<VaultState>()(derivingSingleVaultFields((set, get) => ({
  ...EMPTY_OPEN_VAULTS,
  isUnlocked: false,
  vaultExists: false,
  credentials: [],
  isLoading: false,
  error: null,
  currentVaultPath: null,
  recentVaults: [],
  hiddenTeamVaults: [],
  cloudSyncState: null,
  cloudVaultExists: null,
  cloudBackups: [],
  cloudBackupRetentionDays: null,
  loadingBackups: false,
  localBackupState: null,
  localBackups: [],
  loadingLocalBackups: false,
  isNetworkVault: false,
  lockedReason: null,
  vaultType: "personal",
  teamVaultId: null,
  teamSyncState: null,
  syncFailures: 0,
  autoConnectInProgress: false,
  autoConnectError: null,
  biometricAvailable: false,
  biometricEnabled: false,
  biometricUnlockInProgress: false,

  refreshOpenVaults: async () => {
    const reported = await readOpenVaults();
    if (reported !== null) set(followReported(reported));
  },

  /** Recent vaults and hidden team vaults as saved, for the panel's locked rows. */
  refreshPanelLists: async () => {
    try {
      const settings = await invoke<{ recent_vaults?: string[]; hidden_team_vaults?: string[] }>("settings_get");
      set({ recentVaults: settings.recent_vaults ?? [], hiddenTeamVaults: settings.hidden_team_vaults ?? [] });
    } catch (err) {
      console.warn("Could not read the vault lists:", err);
    }
  },

  activateVault: async (vaultId: string) => {
    const report = await invoke<unknown>("open_vaults_activate", { vaultId });
    if (isOpenVaultsReport(report)) set(followReported(report));
    // A selection made in the vault now in front stays; one made in another vault ends.
    if (useEntryStore.getState().selectionVaultId !== vaultId) useEntryStore.getState().clearSelection();
    const front = get().openVaults.find((v) => v.id === vaultId);
    if (front?.kind === "personal" && front.path) set({ currentVaultPath: front.path });
    if (front?.kind === "team") {
      await useTeamStore.getState().loadMyVaultRole(vaultId);
      await useTeamStore.getState().loadFolderPermissions(vaultId);
    }
    if (get().isUnlocked) {
      await get().loadCredentials();
      await useEntryStore.getState().loadAll();
    }
  },

  lockOneVault: async (vaultId: string) => {
    await invoke("vault_lock_one", { vaultId });
    await get().followLockedVaults();
  },

  closeOneVault: async (vaultId: string) => {
    await invoke("vault_close", { vaultId });
    await get().followLockedVaults();
  },

  followLockedVaults: async () => {
    await get().refreshOpenVaults();
    await get().refreshPanelLists();
    clearSessionsIfNothingOpen(get().openVaults);
    if (!get().isUnlocked) {
      useEntryStore.getState().clearSelection();
      set({ credentials: [] });
    }
    // The locked vault's lists go; the vault now in front (if any) shows its own.
    await useEntryStore.getState().loadAll();
  },

  checkVaultStatus: async () => {
    try {
      const [lastFile, settings, reported] = await Promise.all([
        invoke<string>("vault_get_path"),
        invoke<{ recent_vaults?: string[]; hidden_team_vaults?: string[] }>("settings_get"),
        readOpenVaults(),
      ]);
      // The personal vault in front, else the vault file last opened.
      const front = reported?.vaults.find((v) => v.id === reported.activeId && v.kind === "personal");
      const vaultPath = front?.path ?? lastFile;
      const [exists, unlocked] = await Promise.all([
        invoke<boolean>("vault_exists", { filePath: vaultPath }),
        invoke<boolean>("vault_is_unlocked", { filePath: vaultPath }),
      ]);
      set({
        ...(reported === null ? updateActive(get(), unlocked, get().lockedReason) : followReported(reported)),
        vaultExists: exists,
        currentVaultPath: vaultPath,
        recentVaults: settings.recent_vaults ?? [],
        hiddenTeamVaults: settings.hidden_team_vaults ?? [],
      });
      if (unlocked) {
        await get().loadCredentials();
      }
      // Check biometric availability for current vault
      await get().checkBiometric();
    } catch (err) {
      console.error("Failed to check vault status:", err);
    }
  },

  initializeVault: async (masterPassword: string) => {
    set({ isLoading: true, error: null });
    try {
      await invoke("vault_initialize", { filePath: get().currentVaultPath, masterPassword });
      unlockSucceeded(set);
      set({ isUnlocked: true, vaultExists: true, isLoading: false });
      await get().refreshOpenVaults();
      await get().loadCredentials();
    } catch (err) {
      failUnlock(set, err, "Failed to initialize vault");
      throw err;
    }
  },

  unlockVault: async (masterPassword: string, opts?: UnlockOptions) => {
    set({ isLoading: true, error: null });
    try {
      await invoke("vault_unlock", unlockArgs({ filePath: get().currentVaultPath, masterPassword }, opts));
      unlockSucceeded(set);
      set({ isUnlocked: true, isLoading: false });
      await get().refreshOpenVaults();
      await get().loadCredentials();
    } catch (err) {
      failUnlock(set, err, "Invalid master password");
      throw err;
    }
  },

  lockVault: async () => {
    try {
      await invoke("vault_lock");
      useSessionStore.getState().clearAll();
      useEntryStore.getState().clearSelection();
      useLayoutStore.getState().resetLayout();
      useSyncStore.getState().resetForLock();
      set({ ...updateActive(get(), false, null), credentials: [] });
    } catch (err) {
      console.error("Failed to lock vault:", err);
    }
  },

  lockAllVaults: async () => {
    try {
      await invoke("vault_lock");
    } catch (err) {
      console.error("Failed to lock the vaults:", err);
      return;
    }
    useSessionStore.getState().clearAll();
    useEntryStore.getState().clearSelection();
    useLayoutStore.getState().resetLayout();
    useSyncStore.getState().resetForLock();
    set({ ...updateActive(get(), false, null), credentials: [] });
    await get().refreshOpenVaults();
    await get().refreshPanelLists();
    useEntryStore.setState({ entries: [], folders: [] });
  },

  setLocked: () => {
    useSyncStore.getState().resetForLock();
    set({ ...updateActive(get(), false, null), credentials: [] });
  },

  setSoftLocked: (reason: SoftLockReason = "open_elsewhere") => {
    useSyncStore.getState().resetForLock();
    set({ ...updateActive(get(), false, reason), credentials: [] });
  },

  createVault: async (filePath: string, masterPassword: string) => {
    set({ isLoading: true, error: null });
    try {
      const resultPath = await invoke<string>("vault_create", { filePath, masterPassword });
      unlockSucceeded(set);
      useEntryStore.getState().clearSelection();
      const settings = await invoke<{ recent_vaults?: string[] }>("settings_get");
      set({
        isLoading: false,
        isUnlocked: true,
        vaultExists: true,
        currentVaultPath: resultPath,
        credentials: [],
        recentVaults: settings.recent_vaults ?? [],
      });
      await get().refreshOpenVaults();
    } catch (err) {
      failUnlock(set, err, "Failed to create vault");
      throw err;
    }
  },

  openVault: async (filePath: string) => {
    set({ isLoading: true, error: null });
    try {
      const result = await invoke<{ filePath: string; exists: boolean; unlocked?: boolean }>("vault_open", { filePath });
      const resultPath = result.filePath;
      const exists = result.exists;
      // Selecting a file never closes another vault: tabs of open vaults' sessions stay.
      useEntryStore.getState().clearSelection();
      await get().refreshOpenVaults();
      if (result.unlocked === true) {
        set({ isLoading: false, vaultExists: true, currentVaultPath: resultPath });
        await get().loadCredentials();
        await useEntryStore.getState().loadAll();
        await get().checkBiometric();
        return true;
      }
      set({ isUnlocked: false });
      const settings = await invoke<{ recent_vaults?: string[] }>("settings_get");
      // Check if this is a network vault
      let isNetwork = false;
      try {
        isNetwork = await invoke<boolean>("vault_is_network_path", { filePath: resultPath });
      } catch { /* ignore — IPC may not exist */ }

      set({
        isLoading: false,
        isUnlocked: false,
        vaultExists: exists,
        currentVaultPath: resultPath,
        credentials: [],
        recentVaults: settings.recent_vaults ?? [],
        isNetworkVault: isNetwork,
      });
      // Check biometric availability for newly opened vault
      await get().checkBiometric();
      return false;
    } catch (err) {
      set({
        isLoading: false,
        error: errorText(err, "Failed to open vault"),
      });
      throw err;
    }
  },

  pickVaultFile: async (mode: "open" | "save", defaultName?: string) => {
    try {
      return await invoke<string | null>("vault_pick_file", defaultName === undefined ? { mode } : { mode, defaultName });
    } catch (err) {
      console.error("Failed to pick vault file:", err);
      return null;
    }
  },

  loadCredentials: async () => {
    try {
      const credentials = await vaultInvoke<CredentialMeta[]>("credential_list");
      set({ credentials });
    } catch (err) {
      console.error("Failed to load credentials:", err);
    }
  },

  getCredential: async (id: string) => {
    return await vaultInvoke<CredentialDto>("credential_get", { id });
  },

  createCredential: async (params) => {
    set({ error: null });
    try {
      const credential = await vaultInvoke<CredentialMeta>("credential_create", {
        name: params.name,
        username: params.username || null,
        password: params.password || null,
        domain: params.domain || null,
        private_key: params.privateKey || null,
        totp_secret: params.totpSecret || null,
        tags: params.tags,
        credential_type: params.credentialType || null,
        public_key: params.publicKey || null,
        fingerprint: params.fingerprint || null,
        totp_issuer: params.totpIssuer || null,
        totp_label: params.totpLabel || null,
        totp_algorithm: params.totpAlgorithm || null,
        totp_digits: params.totpDigits || null,
        totp_period: params.totpPeriod || null,
        ssh_auth_method: params.sshAuthMethod || null,
      });
      await get().loadCredentials();
      // Credentials are entries — refresh the entry tree so the sidebar updates
      useEntryStore.getState().loadAll();
      return credential;
    } catch (err) {
      const msg =
        errorText(err, "Failed to create credential");
      set({ error: msg });
      throw err;
    }
  },

  updateCredential: async (id, params) => {
    set({ error: null });
    try {
      const credential = await vaultInvoke<CredentialMeta>("credential_update", {
        id,
        name: params.name,
        username: params.username !== undefined ? params.username : undefined,
        password: params.password !== undefined ? params.password : undefined,
        domain: params.domain !== undefined ? params.domain : undefined,
        private_key:
          params.privateKey !== undefined ? params.privateKey : undefined,
        totp_secret:
          params.totpSecret !== undefined ? params.totpSecret : undefined,
        tags: params.tags,
        credential_type: params.credentialType,
        public_key: params.publicKey,
        fingerprint: params.fingerprint,
        totp_issuer:
          params.totpIssuer !== undefined ? params.totpIssuer : undefined,
        totp_label:
          params.totpLabel !== undefined ? params.totpLabel : undefined,
        totp_algorithm:
          params.totpAlgorithm !== undefined ? params.totpAlgorithm : undefined,
        totp_digits:
          params.totpDigits !== undefined ? params.totpDigits : undefined,
        totp_period:
          params.totpPeriod !== undefined ? params.totpPeriod : undefined,
        ssh_auth_method:
          params.sshAuthMethod !== undefined ? params.sshAuthMethod : undefined,
      });
      await get().loadCredentials();
      return credential;
    } catch (err) {
      const msg =
        errorText(err, "Failed to update credential");
      set({ error: msg });
      throw err;
    }
  },

  deleteCredential: async (id: string) => {
    set({ error: null });
    try {
      await vaultInvoke("credential_delete", { id });
      await get().loadCredentials();
    } catch (err) {
      const msg =
        errorText(err, "Failed to delete credential");
      set({ error: msg });
      throw err;
    }
  },

  clearError: () => set({ error: null }),

  // ── Cloud sync ──────────────────────────────────────────────

  checkCloudVault: async () => {
    try {
      const exists = await invoke<boolean>("cloud_vault_exists");
      set({ cloudVaultExists: exists });
      return exists;
    } catch (err) {
      console.error("Failed to check cloud vault:", err);
      set({ cloudVaultExists: false });
      return false;
    }
  },

  enableCloudSync: async (vaultId) => {
    try {
      const named = vaultId ?? personalInFront(get());
      await invoke("cloud_sync_enable", { vaultId: named });
      await get().fetchCloudSyncState(named);
    } catch (err) {
      console.error("Failed to enable cloud sync:", err);
      throw err;
    }
  },

  disableCloudSync: async (vaultId) => {
    try {
      await invoke("cloud_sync_disable", { vaultId: vaultId ?? personalInFront(get()) });
      set({ cloudSyncState: { status: "disabled", lastSyncedAt: null, error: null, enabled: false, notice: null } });
    } catch (err) {
      console.error("Failed to disable cloud sync:", err);
      throw err;
    }
  },

  syncNow: async (vaultId) => {
    try {
      const named = vaultId ?? personalInFront(get());
      await invoke("cloud_sync_now", { vaultId: named });
      await get().fetchCloudSyncState(named);
    } catch (err) {
      console.error("Failed to sync:", err);
      throw err;
    }
  },

  restoreFromCloud: async (masterPassword: string) => {
    set({ isLoading: true, error: null });
    try {
      const vaultId = personalInFront(get());
      const result = await invoke<RestoreResult | null>("cloud_vault_restore", { masterPassword, vaultId });
      const rerun = (mode: "rollback" | "new-vault", targetPath: string | null) =>
        invoke<RestoreResult>("cloud_vault_restore", { masterPassword, vaultId, mode, targetPath });
      if (showRestorePreview(result, rerun)) {
        set({ isLoading: false });
        return;
      }
      unlockSucceeded(set);
      set({ isUnlocked: true, vaultExists: true, isLoading: false });
      await get().refreshOpenVaults();
      await get().loadCredentials();
    } catch (err) {
      failUnlock(set, err, "Failed to restore vault from cloud");
      throw err;
    }
  },

  deleteCloudVault: async (vaultId) => {
    try {
      await invoke("cloud_vault_delete", { vaultId: vaultId ?? personalInFront(get()) });
      set({ cloudVaultExists: false });
    } catch (err) {
      console.error("Failed to delete cloud vault:", err);
      throw err;
    }
  },

  setCloudSyncState: (state: CloudSyncState) => {
    set({ cloudSyncState: state });
  },

  fetchCloudSyncState: async (vaultId) => {
    try {
      const state = await invoke<CloudSyncState>("cloud_sync_get_state", { vaultId: vaultId ?? personalInFront(get()) });
      set({ cloudSyncState: state });
    } catch (err) {
      console.error("Failed to fetch cloud sync state:", err);
    }
  },

  // ── Cloud backup history ──────────────────────────────────

  listCloudBackups: async () => {
    set({ loadingBackups: true });
    try {
      const backups = await invoke<CloudBackupEntry[]>("cloud_backup_list_all");
      set({ cloudBackups: backups, loadingBackups: false });
    } catch (err) {
      console.error("Failed to list cloud backups:", err);
      set({ cloudBackups: [], loadingBackups: false });
    }
  },

  restoreFromBackup: async (storagePath: string, masterPassword: string, vaultName?: string) => {
    set({ isLoading: true, error: null });
    try {
      const vaultId = personalInFront(get());
      const result = await invoke<RestoreResult | null>("cloud_backup_restore", { storagePath, masterPassword, vaultName, vaultId });
      const rerun = (mode: "rollback" | "new-vault", targetPath: string | null) =>
        invoke<RestoreResult>("cloud_backup_restore", { storagePath, masterPassword, vaultName, vaultId, mode, targetPath });
      if (showRestorePreview(result, rerun)) {
        set({ isLoading: false });
        return;
      }
      unlockSucceeded(set);
      set({ isUnlocked: true, vaultExists: true, isLoading: false });
      await get().refreshOpenVaults();
      await get().loadCredentials();
    } catch (err) {
      failUnlock(set, err, "Failed to restore from backup");
      throw err;
    }
  },

  getCloudBackupRetention: async () => {
    try {
      const limit = await invoke<number>("cloud_backup_get_retention");
      set({ cloudBackupRetentionDays: limit });
    } catch (err) {
      console.error("Failed to get cloud backup limit:", err);
    }
  },

  // ── Local backup ──────────────────────────────────────────────

  fetchLocalBackupState: async (vaultId) => {
    try {
      const state = await invoke<LocalBackupState>("local_backup_get_state", { vaultId: vaultId ?? personalInFront(get()) });
      set({ localBackupState: state });
    } catch (err) {
      console.error("Failed to fetch local backup state:", err);
    }
  },

  setLocalBackupState: (state: LocalBackupState) => {
    set({ localBackupState: state });
  },

  enableLocalBackup: async (backupPath: string, vaultId) => {
    try {
      const named = vaultId ?? personalInFront(get());
      await invoke("local_backup_enable", { backupPath, vaultId: named });
      await get().fetchLocalBackupState(named);
      await get().listLocalBackups(named);
    } catch (err) {
      console.error("Failed to enable local backup:", err);
      throw err;
    }
  },

  disableLocalBackup: async (vaultId) => {
    try {
      await invoke("local_backup_disable", { vaultId: vaultId ?? personalInFront(get()) });
      set({
        localBackupState: {
          status: "disabled",
          lastBackedUpAt: null,
          error: null,
          enabled: false,
          backupPath: null,
          retentionDays: 30,
        },
      });
    } catch (err) {
      console.error("Failed to disable local backup:", err);
      throw err;
    }
  },

  localBackupNow: async (vaultId) => {
    try {
      const named = vaultId ?? personalInFront(get());
      await invoke("local_backup_now", { vaultId: named });
      await get().fetchLocalBackupState(named);
      await get().listLocalBackups(named);
    } catch (err) {
      console.error("Failed to run local backup:", err);
      throw err;
    }
  },

  listLocalBackups: async (vaultId) => {
    set({ loadingLocalBackups: true });
    try {
      const backups = await invoke<LocalBackupEntry[]>("local_backup_list", { vaultId: vaultId ?? personalInFront(get()) });
      set({ localBackups: backups, loadingLocalBackups: false });
    } catch (err) {
      console.error("Failed to list local backups:", err);
      set({ localBackups: [], loadingLocalBackups: false });
    }
  },

  deleteLocalBackup: async (fullPath: string, vaultId) => {
    try {
      const named = vaultId ?? personalInFront(get());
      await invoke("local_backup_delete", { fullPath, vaultId: named });
      await get().listLocalBackups(named);
    } catch (err) {
      console.error("Failed to delete local backup:", err);
      throw err;
    }
  },

  updateLocalBackupSettings: async (opts, vaultId) => {
    try {
      const named = vaultId ?? personalInFront(get());
      await invoke("local_backup_update_settings", { ...opts, vaultId: named });
      await get().fetchLocalBackupState(named);
    } catch (err) {
      console.error("Failed to update local backup settings:", err);
      throw err;
    }
  },

  selectLocalBackupFolder: async () => {
    try {
      return await invoke<string | null>("local_backup_select_folder");
    } catch (err) {
      console.error("Failed to select backup folder:", err);
      return null;
    }
  },

  // ── Team vault ──────────────────────────────────────────────

  openTeamVault: async (teamVaultId: string) => {
    set({ isLoading: true, error: null });
    try {
      await invoke("team_vault_open", { teamVaultId });
      // Opening a team vault never closes another vault: tabs of open vaults' sessions stay.
      useEntryStore.getState().clearSelection();
      set({ ...openTeam(get(), teamVaultId), isLoading: false, isNetworkVault: false });
      await get().refreshOpenVaults();
      await get().loadCredentials();
      // Refresh team vault list (member counts may have changed via auto-enrollment)
      await useTeamStore.getState().loadTeamVaults();
      // Load permission state for the active team vault
      await useTeamStore.getState().loadMyVaultRole(teamVaultId);
      await useTeamStore.getState().loadFolderPermissions(teamVaultId);
    } catch (err) {
      const msg = errorText(err, "Failed to open team vault");
      set({ isLoading: false, error: msg });
      throw err;
    }
  },

  closeTeamVault: async () => {
    try {
      await invoke("team_vault_close", { teamVaultId: get().teamVaultId });
      useEntryStore.getState().clearSelection();
      set({
        ...closeTeam(get()),
        teamSyncState: null,
        syncFailures: 0,
        credentials: [],
      });
      await get().refreshOpenVaults();
      clearSessionsIfNothingOpen(get().openVaults);
      // The personal vault still open comes to front; with nothing open the Vaults pane says so.
      if (get().isUnlocked) {
        await get().loadCredentials();
        await useEntryStore.getState().loadAll();
      }
      // Clear permission state
      useTeamStore.setState({
        myVaultRole: null,
        folderPermissions: new Map(),
        permissionsUnconfigured: true,
      });
    } catch (err) {
      console.error("Failed to close team vault:", err);
    }
  },

  teamSyncNow: async () => {
    try {
      await invoke("team_vault_sync_now", { teamVaultId: get().teamVaultId });
      await get().fetchTeamSyncState();
    } catch (err) {
      console.error("Failed to sync team vault:", err);
      throw err;
    }
  },

  fetchTeamSyncState: async () => {
    try {
      const state = await invoke<TeamSyncState>("team_vault_sync_state", { teamVaultId: get().teamVaultId });
      set({ teamSyncState: state });
    } catch (err) {
      console.error("Failed to fetch team sync state:", err);
    }
  },

  setSyncFailures: (count: number) => {
    set({ syncFailures: count });
  },

  setTeamSyncState: (state: TeamSyncState) => {
    const prev = get().teamSyncState;
    set({ teamSyncState: state });
    // Refresh team vault metadata (member counts, etc.) when a sync completes
    if (state.status === 'synced' && prev?.status !== 'synced') {
      useTeamStore.getState().loadTeamVaults().catch(() => {});
    }
  },

  // ── Startup team vault connect ─────────────────────────────

  setAutoConnectInProgress: (inProgress: boolean) => {
    set({ autoConnectInProgress: inProgress });
  },

  setAutoConnectError: (error: string | null) => {
    set({ autoConnectError: error });
  },

  removeRecentVault: async (vaultPath: string) => {
    const updated = await invoke<string[]>("settings_remove_recent_vault", { vaultPath });
    set({ recentVaults: updated });
  },


  // ── Biometric unlock ────────────────────────────────────────────

  checkBiometric: async () => {
    try {
      const available = await invoke<boolean>("biometric_available");
      const vaultPath = get().currentVaultPath;
      const enabled = available && vaultPath
        ? await invoke<boolean>("biometric_enabled", { vaultPath })
        : false;
      set({ biometricAvailable: available, biometricEnabled: enabled });
    } catch {
      set({ biometricAvailable: false, biometricEnabled: false });
    }
  },

  enableBiometric: async () => {
    await invoke("biometric_enable", { vaultId: personalInFront(get()) });
    set({ biometricEnabled: true });
  },

  disableBiometric: async () => {
    await invoke("biometric_disable", { vaultPath: get().currentVaultPath });
    set({ biometricEnabled: false });
  },

  biometricUnlock: async (opts?: UnlockOptions) => {
    set({ biometricUnlockInProgress: true, error: null });
    try {
      // Names the vault file this screen shows: main opens that file and no other.
      await invoke("biometric_unlock", unlockArgs({ vaultPath: get().currentVaultPath }, opts));
      unlockSucceeded(set);
      set({ isUnlocked: true, biometricUnlockInProgress: false });
      await get().refreshOpenVaults();
      await get().loadCredentials();
    } catch (err) {
      set({ biometricUnlockInProgress: false });
      useSyncStore.getState().setOpenWaiting(null);
      // A cancelled prompt stays silent; sync errors open their dialog.
      const { payload } = classifyUnlockError(err, "");
      if (payload) useSyncStore.getState().setOpenError(payload);
      throw err;
    }
  },
})));
