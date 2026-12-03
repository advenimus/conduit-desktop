// What a vault lock does to the chats open here. Before a lock the user starts, the warning names the
// chats that use the vault. On any lock (the user's, idle, screen lock, sign-out, or another device
// taking the vault) those chats pause, while their sessions are still open, so each records which of
// its sessions in that vault the lock closes. The lock itself closes the sessions afterwards.

import type { ChatHost } from './chat-host.js';
import type { VaultLockCause } from './chat-events.js';
import type { VaultReach } from './vault-reach.js';
import { chatsUsingVaults, type ChatAtLock, type ChatUsingVault, type LockingVault } from './chat-vault-use.js';
import { owningChat, type SessionRecord, type SessionVault } from '../session-record.js';

export interface LockedVaultInfo {
  readonly name: string;
  /** How its questions name it: a personal vault's file, a team vault's id. */
  readonly questionId: string;
  /** A personal vault's file. */
  readonly path: string | null;
}

export interface VaultLockPauseDeps {
  readonly host: Pick<ChatHost, 'openChats' | 'isWorking' | 'pause'>;
  reachOf(chatId: string): VaultReach | null;
  actedIn(chatId: string): readonly SessionVault[];
  sessions(): Iterable<SessionRecord>;
  /** The questions waiting now. */
  waiting(): readonly { readonly chat: { readonly id: string } | null; readonly vault: { readonly id: string } }[];
  /** An open vault; null when it is not open. */
  vaultOf(ref: SessionVault): LockedVaultInfo | null;
}

function chatsAtLock(deps: VaultLockPauseDeps): ChatAtLock[] {
  const records = [...deps.sessions()];
  const waiting = deps.waiting();
  return deps.host.openChats().map((chatId) => ({
    chatId,
    working: deps.host.isWorking(chatId),
    reach: deps.reachOf(chatId),
    acted: deps.actedIn(chatId),
    sessions: records.filter((r) => owningChat(r)?.id === chatId).map((r) => ({ id: r.session_id, name: r.name, vault: r.origin.vault })),
    asking: waiting.filter((q) => q.chat?.id === chatId).map((q) => q.vault.id),
  }));
}

type OpenLockingVault = LockingVault & { readonly open: LockedVaultInfo };

function lockingVaults(deps: VaultLockPauseDeps, refs: readonly SessionVault[]): OpenLockingVault[] {
  return refs.flatMap((ref) => {
    const open = deps.vaultOf(ref);
    return open === null ? [] : [{ ref, questionId: open.questionId, open }];
  });
}

/** The chats that use any of these vaults, with their sessions in it: the chats a lock of them pauses. */
export function chatsUsing(deps: VaultLockPauseDeps, refs: readonly SessionVault[]): ChatUsingVault[] {
  return chatsUsingVaults(chatsAtLock(deps), lockingVaults(deps, refs));
}

/**
 * Pauses the chats that use these vaults, before the lock closes anything. A lock here closes their
 * sessions in the vault; when the vault locked because of something elsewhere, they stay up. Returns
 * the chats paused.
 */
export function pauseChatsUsing(deps: VaultLockPauseDeps, refs: readonly SessionVault[], cause: VaultLockCause): string[] {
  const vaults = lockingVaults(deps, refs);
  return chatsUsingVaults(chatsAtLock(deps), vaults).flatMap((using) => {
    // The chat is named with one of these vaults, so it is found.
    const { open } = vaults.find((v) => v.ref === using.vault)!;
    const vault = { id: using.vault.vaultId, name: open.name, kind: using.vault.kind, path: open.path };
    const closed = cause === 'locked' ? using.sessions.map(({ id, name }) => ({ id, name })) : [];
    return deps.host.pause(using.chatId, { vault, cause, closed }) ? [using.chatId] : [];
  });
}
