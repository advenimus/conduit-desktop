import type { AppState } from '../services/state.js';
import type { SnapshotWriter } from '../services/vault/backup-snapshot.js';

/**
 * Backups of an engine-managed vault read a VACUUM INTO snapshot of its working copy. The writer
 * is tied to that vault's lineage, so it never snapshots another vault.
 */
export function backupSnapshot(state: Pick<AppState, 'appSync'>, lineageId: string): SnapshotWriter | null {
  if (!state.appSync.isEngineManaged(lineageId)) return null;
  return (target) => state.appSync.snapshotForBackup(target, lineageId);
}
