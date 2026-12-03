// Which chats use a vault that is about to lock: those are the chats a lock warns about and pauses.
// A chat uses a vault when it owns an open session opened from it, or when it is working now, can
// reach the vault, and has acted in it or waits on a question about it. Pure.

import type { SessionVault } from '../session-record.js';
import { sameVault } from '../vault-lock-scope.js';
import { reachesVault, type VaultReach } from './vault-reach.js';

/** A vault that is locking: as sessions and requests name it, and as its questions name it. */
export interface LockingVault {
  readonly ref: SessionVault;
  /** A personal vault's questions name it by file; a team vault's by its id. */
  readonly questionId: string;
}

export interface ChatSession {
  readonly id: string;
  readonly name: string;
  readonly vault: SessionVault | null;
}

/** One chat open here, as a lock sees it. */
export interface ChatAtLock {
  readonly chatId: string;
  /** A reply is running, or a question of it waits. */
  readonly working: boolean;
  /** Null: the chat's reach is not known here, so it reaches no vault. */
  readonly reach: VaultReach | null;
  /** The vaults its requests reached. */
  readonly acted: readonly SessionVault[];
  /** The open sessions it owns. */
  readonly sessions: readonly ChatSession[];
  /** The vaults its waiting questions name, by question vault id. */
  readonly asking: readonly string[];
}

export interface ChatUsingVault {
  readonly chatId: string;
  readonly vault: SessionVault;
  /** Its open sessions in that vault. */
  readonly sessions: readonly { readonly id: string; readonly name: string }[];
}

function sessionsIn(chat: ChatAtLock, vault: LockingVault): { id: string; name: string }[] {
  return chat.sessions.filter((s) => sameVault(s.vault, vault.ref)).map(({ id, name }) => ({ id, name }));
}

function workingIn(chat: ChatAtLock, vault: LockingVault): boolean {
  if (!chat.working || chat.reach === null || !reachesVault(chat.reach, vault.ref.vaultId)) return false;
  return chat.acted.some((v) => sameVault(v, vault.ref)) || chat.asking.includes(vault.questionId);
}

/** The chats that use any of the locking vaults, each once, named with the first vault it uses. */
export function chatsUsingVaults(chats: readonly ChatAtLock[], vaults: readonly LockingVault[]): ChatUsingVault[] {
  return chats.flatMap((chat) => {
    for (const vault of vaults) {
      const sessions = sessionsIn(chat, vault);
      if (sessions.length > 0 || workingIn(chat, vault)) return [{ chatId: chat.chatId, vault: vault.ref, sessions }];
    }
    return [];
  });
}
