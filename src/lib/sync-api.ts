import { invoke } from "./electron";
import { personalInFront, useVaultStore } from "../stores/vaultStore";
import type {
  CandidatePreview,
  CandidateSummary,
  ConfirmSideFilesResult,
  ConflictGroup,
  CopyAction,
  CopyActionResult,
  CopyInfo,
  ForkResultDto,
  PasswordFlowResult,
  RecentlyDeletedItem,
  ReleaseOwnershipResult,
  ResolveGroupRequest,
  ResolveRequest,
  ResolveResult,
  SetEnabledResult,
  SideFileTuple,
  SnapshotSummary,
  SyncDeviceInfo,
  SyncNowResult,
  SyncRegKey,
  SyncRowKey,
  SyncStateResponse,
  UndoApplyResult,
  UndoPreview,
  VaultOwnershipRow,
} from "../types/sync";

/** Calls a sync channel for the personal vault the window shows, unless the call names its vault. */
function syncInvoke<T>(channel: string, args: Record<string, unknown> = {}): Promise<T> {
  const named = args.lineageId !== undefined && args.lineageId !== null;
  return invoke<T>(channel, named ? args : { ...args, lineageId: personalInFront(useVaultStore.getState()) });
}

/** Typed wrappers for the personal-vault sync channels (docs/MULTI_DEVICE_SYNC.md 11.1); each names its vault. */
export const syncApi = {
  getState: () => syncInvoke<SyncStateResponse>("sync_get_state"),
  syncNow: () => syncInvoke<SyncNowResult>("sync_now"),
  listDevices: () => syncInvoke<SyncDeviceInfo[]>("sync_list_devices"),
  listCopies: (rescan: boolean) => syncInvoke<CopyInfo[]>("sync_list_copies", { rescan }),
  copyAction: (path: string, action: CopyAction, targetPath?: string) =>
    syncInvoke<CopyActionResult>("sync_copy_action", { path, action, targetPath }),
  confirmSideFiles: (tuples: readonly SideFileTuple[], walReviewed: boolean) =>
    syncInvoke<ConfirmSideFilesResult>("sync_confirm_side_files", { tuples, walReviewed }),
  reviewSideFileWal: () => syncInvoke<{ candidateId: string }>("sync_review_side_file_wal"),
  locateFile: (path: string) => syncInvoke<boolean>("sync_locate_file", { path }),
  saveNewCopy: (path: string) => syncInvoke<boolean>("sync_save_new_copy", { path }),
  undoRebind: () => syncInvoke<boolean>("sync_undo_rebind"),
  makeSeparateVault: (targetPath: string, promptId?: string, lineageId?: string) =>
    syncInvoke<ForkResultDto>("sync_make_separate_vault", { targetPath, promptId, lineageId }),
  /** Every open personal vault's ownership answer, for the banners of each. */
  ownershipList: () => invoke<VaultOwnershipRow[]>("sync_ownership_list"),
  exportUnsynced: (lineageId?: string) => syncInvoke<{ path: string }>("sync_export_unsynced", { lineageId }),
  dismissPrompt: (promptId: string) => syncInvoke<void>("sync_dismiss_prompt", { promptId }),
  dismissNotice: (noticeId: string) => syncInvoke<boolean>("sync_dismiss_notice", { noticeId }),
  setEnabled: (enabled: boolean) => syncInvoke<SetEnabledResult>("sync_set_enabled", { enabled }),
  enterNewPassword: (password: string) => syncInvoke<PasswordFlowResult>("sync_enter_new_password", { password }),
  adoptLegacyPassword: (newPassword: string, previousPassword: string | null) =>
    syncInvoke<PasswordFlowResult>("sync_adopt_legacy_password", { newPassword, previousPassword }),
  resolveConcurrentEpoch: (otherPassword: string, winnerEpochId: string) =>
    syncInvoke<PasswordFlowResult>("sync_resolve_concurrent_epoch", { otherPassword, winnerEpochId }),

  /** Answers the reconnect conflict of the vault that raised it. */
  sessionTakeover: (lineageId: string) => syncInvoke<void>("vault_session_takeover", { lineageId }),
  sessionLockHere: (lineageId: string) => syncInvoke<void>("vault_session_lock_here", { lineageId }),
  sessionStopWaiting: (deviceId: string) => syncInvoke<void>("vault_session_stop_waiting", { deviceId }),
  /** null: the unlock in progress (its first-open wait); else an open vault's wait, by default the one on screen. */
  sessionOpenNow: (lineageId?: string | null) =>
    invoke<void>("vault_session_open_now", { lineageId: lineageId === undefined ? personalInFront(useVaultStore.getState()) : lineageId }),

  listConflicts: () => syncInvoke<ConflictGroup[]>("sync_list_conflicts"),
  resolve: (request: ResolveRequest) => syncInvoke<ResolveResult>("sync_resolve", { request }),
  resolveGroup: (request: ResolveGroupRequest) => syncInvoke<ResolveResult>("sync_resolve_group", { request }),
  snooze: (snoozeKey: string) => syncInvoke<ResolveResult>("sync_snooze", { snoozeKey }),
  /** Copies a secret version in the main process; the window never receives it. */
  copySecret: (key: SyncRegKey, versionId: string) =>
    syncInvoke<{ copied: boolean }>("sync_copy_secret", { key, versionId }),
  recoverUndecryptable: (key: SyncRegKey, versionId: string, oldPassword: string) =>
    syncInvoke<{ ok: boolean }>("sync_recover_undecryptable", { key, versionId, oldPassword }),

  listCandidates: () => syncInvoke<CandidateSummary[]>("sync_candidate_list"),
  candidatePreview: (id: string) => syncInvoke<CandidatePreview>("sync_candidate_preview", { id }),
  candidateApply: (id: string, deleteMissing: readonly SyncRowKey[]) =>
    syncInvoke<ResolveResult>("sync_candidate_apply", { id, deleteMissing }),
  candidateDiscard: (id: string) => syncInvoke<void>("sync_candidate_discard", { id }),
  candidateAddFile: (path: string) => syncInvoke<{ candidateId: string }>("sync_candidate_add_file", { path }),
  heldApply: (choice: "apply" | "keep-mine") => syncInvoke<ResolveResult>("sync_held_apply", { choice }),

  listSnapshots: () => syncInvoke<SnapshotSummary[]>("sync_list_snapshots"),
  undoPreview: (snapshotId: string) => syncInvoke<UndoPreview>("sync_undo_preview", { snapshotId }),
  undoApply: (snapshotId: string, rows: readonly SyncRowKey[], fields: readonly SyncRegKey[]) =>
    syncInvoke<UndoApplyResult>("sync_undo_apply", { snapshotId, rows, fields }),
  recentlyDeleted: (showAll: boolean) => syncInvoke<RecentlyDeletedItem[]>("sync_recently_deleted", { showAll }),
  restoreDeleted: (rows: readonly SyncRowKey[]) => syncInvoke<ResolveResult>("sync_restore_deleted", { rows }),
  deletePermanently: (rows: readonly SyncRowKey[] | null, all: boolean) =>
    syncInvoke<void>("sync_delete_permanently", all ? { all: true } : { rows: rows ?? [] }),

  releaseOwnership: () => syncInvoke<ReleaseOwnershipResult>("sync_release_ownership"),
  makeOwnCopy: (ticket: string, targetPath: string) => syncInvoke<ForkResultDto>("sync_make_own_copy", { ticket, targetPath }),

  pickVaultFile: (mode: "open" | "save", opts?: { defaultDir?: string | null }) =>
    invoke<string | null>("vault_pick_file", opts?.defaultDir ? { mode, defaultDir: opts.defaultDir } : { mode }),
  openPricing: () => invoke<void>("auth_open_pricing"),
  openTeamTrial: () => invoke<void>("auth_open_team_trial"),
};

