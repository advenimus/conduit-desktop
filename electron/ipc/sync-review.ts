/**
 * IPC channels of personal-vault review (docs/MULTI_DEVICE_SYNC.md 4.7, 4.9, 5.10, 7; channel
 * list in 11.1): the conflict queue, copying and recovering secrets, candidate merges, held changes from older apps, targeted
 * undo and Recently deleted. Every write runs in the engine's lane (app-sync-review.ts). The
 * argument object is validated here; keys and choices are validated again in app-sync-dto-map.
 */

import { ipcMain } from 'electron';
import { secretClipboard } from '../services/secret-clipboard.js';
import * as review from '../services/sync/app-sync-review.js';
import type { EngineVault } from '../services/sync/app-sync-review.js';
import { AppState } from '../services/state.js';
import {
  InvalidSyncRequest,
  oneOf,
  optionalBoolean,
  optionalList,
  requireFilePath,
  requireList,
  requirePassword,
  requireRecord,
  requireString,
  type IpcArgs,
} from './sync-args.js';
import { handleChannel, type ChannelHandler, type IpcRegistrar } from './sync-errors.js';

export interface SyncReviewDeps {
  /** The open engine-managed vault of `lineageId`, else throws the "sync is not running" message. */
  engineVault(lineageId: string): EngineVault;
}

const HELD_CHOICES = ['apply', 'keep-mine'] as const;

function defaultDeps(): SyncReviewDeps {
  const state = AppState.getInstance();
  return { engineVault: (lineageId) => state.appSync.engineVault(lineageId) };
}

/** Chosen rows, or everything in Recently deleted with `all`. */
async function deletePermanently(v: EngineVault, a: IpcArgs): Promise<void> {
  const all = optionalBoolean(a.all, 'all');
  const rows = all ? undefined : optionalList(a.rows, 'rows');
  if (!all && (rows === undefined || rows.length === 0)) throw new InvalidSyncRequest('rows');
  await review.deleteForever(v, rows, all);
}

export function registerSyncReviewHandlers(deps: SyncReviewDeps = defaultDeps(), ipc: IpcRegistrar = ipcMain): void {
  const on = (channel: string, fn: ChannelHandler): void => handleChannel(ipc, channel, fn);
  // Each review call names the open vault it reviews.
  const v = (a: IpcArgs): EngineVault => deps.engineVault(requireString(a.lineageId, 'vault'));

  on('sync_list_conflicts', (a) => review.listConflictGroups(v(a)));
  on('sync_resolve', (a) => review.resolve(v(a), requireRecord(a.request, 'request')));
  on('sync_resolve_group', (a) => review.resolveGroup(v(a), requireRecord(a.request, 'request')));
  on('sync_snooze', (a) => review.snooze(v(a), requireString(a.snoozeKey, 'snooze key')));
  // A secret version is copied here, never sent to the window.
  on('sync_copy_secret', async (a) => {
    const plaintext = review.reveal(v(a), requireRecord(a.key, 'field'), requireString(a.versionId, 'version'));
    if (plaintext === null) return { copied: false };
    await secretClipboard().copy(plaintext);
    return { copied: true };
  });
  on('sync_recover_undecryptable', async (a) => ({
    ok: await review.recoverSecret(v(a), requireRecord(a.key, 'field'), requireString(a.versionId, 'version'), requirePassword(a.oldPassword, 'password')),
  }));
  on('sync_candidate_list', (a) => review.listCandidates(v(a)));
  on('sync_candidate_preview', (a) => review.candidatePreview(v(a), requireString(a.id, 'candidate')));
  on('sync_candidate_apply', (a) => review.candidateApply(v(a), requireString(a.id, 'candidate'), optionalList(a.deleteMissing, 'rows')));
  on('sync_candidate_discard', (a) => review.candidateDiscard(v(a), requireString(a.id, 'candidate')));
  on('sync_candidate_add_file', async (a) => ({ candidateId: await review.candidateAddFile(v(a), requireFilePath(a.path, 'file')) }));
  on('sync_held_apply', (a) => review.heldApply(v(a), oneOf(a.choice, HELD_CHOICES, 'held choice')));
  on('sync_list_snapshots', (a) => review.listSnapshots(v(a)));
  on('sync_undo_preview', (a) => review.undoPreview(v(a), requireString(a.snapshotId, 'snapshot')));
  on('sync_undo_apply', (a) =>
    review.undoApply(v(a), requireString(a.snapshotId, 'snapshot'), optionalList(a.rows, 'rows') ?? [], optionalList(a.fields, 'fields') ?? []),
  );
  on('sync_recently_deleted', (a) => review.recentlyDeleted(v(a), optionalBoolean(a.showAll, 'show all')));
  on('sync_restore_deleted', (a) => review.restoreDeleted(v(a), requireList(a.rows, 'rows')));
  on('sync_delete_permanently', (a) => deletePermanently(v(a), a));
}
