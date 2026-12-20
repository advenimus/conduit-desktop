/**
 * A request vault for guard tests: the one vault a fake state holds, a team vault while the fake
 * says one is open, else the personal vault of the registry. Tests change the fake to move it.
 */
import type { QuestionVault } from '../../services/approval-queue.js';
import type { SessionVault } from '../../services/session-record.js';
import { errorResponse } from '../ipc-response.js';
import type { RequestVault } from '../request-vault.js';

export interface FakeVaultState {
  getActiveVault(): unknown;
  readonly vault: { isUnlocked(): boolean };
  readonly currentVaultPath: string;
  readonly teamVaultManager: { getActiveVaultId(): string | null; getActiveVaultName(): string | null };
  readonly openVaults: { list(kind?: string): readonly { readonly id: string; readonly vault: unknown }[] };
}

function questionOf(state: FakeVaultState): QuestionVault | null {
  const teamId = state.teamVaultManager.getActiveVaultId();
  if (teamId) return { id: teamId, name: state.teamVaultManager.getActiveVaultName() || 'Team vault' };
  if (!state.vault.isUnlocked()) return null;
  const file = state.currentVaultPath.replace(/.*[/\\]/, '');
  return { id: state.currentVaultPath, name: file.replace(/\.conduit$/, '') || 'Vault' };
}

function refOf(state: FakeVaultState): SessionVault | null {
  const teamId = state.teamVaultManager.getActiveVaultId();
  if (teamId) return { kind: 'team', vaultId: teamId };
  if (!state.vault.isUnlocked()) return null;
  const personal = state.openVaults.list('personal').find((o) => o.vault === state.vault);
  return personal ? { kind: 'personal', vaultId: personal.id } : null;
}

export function reachedVault<V>(state: FakeVaultState): RequestVault<V> {
  const unlocked = (): V | null => {
    const vault = state.getActiveVault() as (V & { isUnlocked(): boolean }) | undefined;
    return vault && vault.isUnlocked() ? vault : null;
  };
  return {
    kind: 'named',
    unlocked,
    reached: () => {
      const vault = unlocked();
      const q = questionOf(state);
      return vault === null || q === null ? [] : [{ vault, label: { id: refOf(state)?.vaultId ?? q.id, name: q.name } }];
    },
    skipped: () => [],
    question: () => questionOf(state),
    record: () => {
      const q = questionOf(state);
      return q === null ? null : { ...q, kind: state.teamVaultManager.getActiveVaultId() === q.id ? 'team' : 'personal' };
    },
    ref: () => refOf(state),
    locked: (message) => errorResponse('VAULT_LOCKED', message),
    hasConflict: () => false,
  };
}
