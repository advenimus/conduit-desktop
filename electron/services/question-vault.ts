import type { QuestionVault } from './approval-queue.js';

export interface QuestionVaultSource {
  readonly currentVaultPath: string;
  readonly vault: { isUnlocked(): boolean };
  readonly teamVaultManager: { getActiveVaultId(): string | null; getActiveVaultName(): string | null };
}

/** Today's single open vault, named the way the user sees it; null when none is open. A personal vault is known by its file. */
export function questionVaultOf(state: QuestionVaultSource): QuestionVault | null {
  const teamVaultId = state.teamVaultManager.getActiveVaultId();
  if (teamVaultId) return { id: teamVaultId, name: state.teamVaultManager.getActiveVaultName() || 'Team vault' };
  if (!state.vault.isUnlocked()) return null;
  const path = state.currentVaultPath;
  const file = path.replace(/.*[/\\]/, '');
  return { id: path, name: file.replace(/\.conduit$/, '') || 'Vault' };
}
