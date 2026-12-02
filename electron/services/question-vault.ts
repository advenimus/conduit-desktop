import type { QuestionVault } from './approval-queue.js';
import { openVaultOf, type OpenVaultSource } from './session-record.js';

export interface QuestionVaultSource extends OpenVaultSource {
  readonly teamVaultManager: OpenVaultSource['teamVaultManager'] & { getActiveVaultName(): string | null };
}

/** Today's single open vault, named the way the user sees it; null when none is open. */
export function questionVaultOf(state: QuestionVaultSource): QuestionVault | null {
  const open = openVaultOf(state);
  if (!open) return null;
  if (open.kind === 'team') return { id: open.vaultId, name: state.teamVaultManager.getActiveVaultName() || 'Team vault' };
  const file = open.path.split(/[/\\]/).pop() ?? '';
  return { id: open.path, name: file.replace(/\.conduit$/, '') || 'Vault' };
}
