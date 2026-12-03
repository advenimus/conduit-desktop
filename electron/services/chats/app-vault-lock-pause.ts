// The app's own parts behind a vault lock's pause of the chats that use the vault.

import type { AppState } from '../state.js';
import { isUsable, type OpenVault } from '../open-vaults.js';
import type { SessionVault } from '../session-record.js';
import { vaultNameOf } from '../vault-name.js';
import { chatReaches } from './chat-reach.js';
import { chatVaultActs } from './chat-vault-acts.js';
import { chatsUsing, type LockedVaultInfo, type VaultLockPauseDeps } from './vault-lock-pause.js';

type PauseState = Pick<AppState, 'chatHost' | 'openVaults' | 'mcpConnections' | 'approvalQueue'>;

const fileOf = (open: OpenVault<unknown>) => (open.vault as { getFilePath(): string }).getFilePath();

function vaultOf(state: PauseState, ref: SessionVault): LockedVaultInfo | null {
  const open = state.openVaults.get(ref.vaultId);
  if (open === null || open.kind !== ref.kind) return null;
  if (open.kind === 'team') return { name: vaultNameOf(open), questionId: open.id, path: null };
  return { name: vaultNameOf(open), questionId: fileOf(open), path: fileOf(open) };
}

export function appVaultLockPause(state: PauseState): VaultLockPauseDeps {
  return {
    host: state.chatHost,
    reachOf: (chatId) => chatReaches.of(chatId),
    actedIn: (chatId) => chatVaultActs.of(chatId),
    sessions: () => state.mcpConnections.values(),
    waiting: () => state.approvalQueue.listPending(),
    vaultOf: (ref) => vaultOf(state, ref),
  };
}

/** What the warning before locking an open vault names: each chat that uses it, with its sessions in it. */
export interface VaultLockWarning {
  readonly chats: readonly { readonly chatId: string; readonly sessions: readonly string[] }[];
}

export function vaultLockWarning(state: PauseState, vaultId: string): VaultLockWarning {
  const open = state.openVaults.get(vaultId);
  if (open === null) return { chats: [] };
  const using = chatsUsing(appVaultLockPause(state), [{ kind: open.kind, vaultId }]);
  return { chats: using.map((c) => ({ chatId: c.chatId, sessions: c.sessions.map((s) => s.name) })) };
}

/** Whether a vault is open and usable now, by its open-vault id. */
export function isVaultOpenIn(openVaults: Pick<AppState['openVaults'], 'get'>, vaultId: string): boolean {
  const open = openVaults.get(vaultId);
  return open !== null && isUsable(open);
}
