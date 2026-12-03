import type { AppState } from '../services/state.js';
import type { SnapshotWriter } from '../services/vault/backup-snapshot.js';

/**
 * Backups of the selected engine-managed vault read a VACUUM INTO snapshot of its working copy.
 * The writer is tied to that vault's lineage, so it never snapshots a vault selected later.
 */
export function backupSnapshot(state: Pick<AppState, 'appSync'>): SnapshotWriter | null {
  const lineageId = state.appSync.isEngineManaged() ? state.appSync.currentLineageId() : null;
  if (lineageId === null) return null;
  return (target) => state.appSync.snapshotForBackup(target, lineageId);
}
