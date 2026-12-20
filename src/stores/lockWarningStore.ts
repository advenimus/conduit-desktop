import { create } from "zustand";
import { invoke } from "../lib/electron";
import { chatTitleOf, useChatListStore } from "./chatListStore";
import { unsavedArticlesIn } from "./unsavedArticlesStore";

/** A chat a lock would pause, with the names of its sessions in the vault. */
export interface ChatInVault {
  chatId: string;
  title: string;
  sessions: string[];
}

interface Asking {
  /** The one vault the lock is for; null when it locks every open vault. */
  vaultName: string | null;
  chats: ChatInVault[];
  /** The articles in it with unsaved changes, which the lock drops. */
  articles: string[];
  answer: (goAhead: boolean) => void;
}

/** The warning before locking a vault that chats are using or that holds unsaved article changes; one at a time. */
interface LockWarningState {
  asking: Asking | null;
}

export const useLockWarningStore = create<LockWarningState>(() => ({ asking: null }));

const UNNAMED_CHAT = "A chat with no message yet";

function titleOf(chatId: string): string {
  return chatTitleOf(chatId, UNNAMED_CHAT);
}

type ChatUse = { chatId: string; sessions: string[] };

async function chatsUsing(vaultId: string): Promise<ChatUse[]> {
  return (await invoke<{ chats?: ChatUse[] } | null>("vault_lock_chats_in_use", { vaultId }))?.chats ?? [];
}

/** A chat that uses several of the vaults is named once, with its sessions from all of them. */
function mergeChats(perVault: readonly ChatUse[][]): ChatUse[] {
  const merged = new Map<string, Set<string>>();
  for (const use of perVault.flat()) {
    const sessions = merged.get(use.chatId) ?? new Set<string>();
    use.sessions.forEach((name) => sessions.add(name));
    merged.set(use.chatId, sessions);
  }
  return [...merged].map(([chatId, sessions]) => ({ chatId, sessions: [...sessions] }));
}

async function askFirst(vaultName: string | null, using: readonly ChatUse[], articles: string[]): Promise<boolean> {
  if (using.length > 0) await useChatListStore.getState().refresh();
  const chats = using.map((c) => ({ chatId: c.chatId, title: titleOf(c.chatId), sessions: c.sessions }));
  useLockWarningStore.getState().asking?.answer(false);
  return new Promise<boolean>((resolve) => {
    const answer = (goAhead: boolean) => {
      useLockWarningStore.setState({ asking: null });
      resolve(goAhead);
    };
    useLockWarningStore.setState({ asking: { vaultName, chats, articles, answer } });
  });
}

/**
 * Before the user locks or closes one open vault: true to go ahead. When chats are using the vault or
 * articles in it have unsaved changes, the user is warned and names them first; the lock then pauses
 * the chats and drops the changes.
 */
export async function confirmVaultLock(vaultId: string, vaultName: string): Promise<boolean> {
  const articles = unsavedArticlesIn([vaultId]);
  let using: ChatUse[];
  try {
    using = await chatsUsing(vaultId);
  } catch (err) {
    // A lock the user asked for is never held back: the chats still pause as it locks.
    console.warn("[vault] could not check which chats use the vault before locking it", err);
    using = [];
  }
  return using.length === 0 && articles.length === 0 ? true : askFirst(vaultName, using, articles);
}

/** The same warning before every open vault locks at once: each chat that uses any of them, named once. */
export async function confirmLockAll(vaultIds: readonly string[]): Promise<boolean> {
  const perVault = await Promise.all(
    vaultIds.map((id) =>
      chatsUsing(id).catch((err: unknown) => {
        console.warn("[vault] could not check which chats use a vault before locking every vault", err);
        return [] as ChatUse[];
      }),
    ),
  );
  const using = mergeChats(perVault);
  const articles = unsavedArticlesIn(vaultIds);
  return using.length === 0 && articles.length === 0 ? true : askFirst(null, using, articles);
}
