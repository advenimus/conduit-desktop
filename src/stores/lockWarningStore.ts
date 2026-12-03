import { create } from "zustand";
import { invoke } from "../lib/electron";
import { useChatListStore } from "./chatListStore";

/** A chat a lock would pause, with the names of its sessions in the vault. */
export interface ChatInVault {
  chatId: string;
  title: string;
  sessions: string[];
}

interface Asking {
  vaultName: string;
  chats: ChatInVault[];
  answer: (goAhead: boolean) => void;
}

/** The warning before locking a vault that chats are using; one at a time. */
interface LockWarningState {
  asking: Asking | null;
}

export const useLockWarningStore = create<LockWarningState>(() => ({ asking: null }));

const UNNAMED_CHAT = "A chat with no message yet";

function titleOf(chatId: string): string {
  return useChatListStore.getState().items.find((c) => c.chatId === chatId)?.title ?? UNNAMED_CHAT;
}

/**
 * Before the user locks one open vault: true to go ahead. When chats are using the vault, the user is
 * warned and names them first; the lock then pauses them.
 */
export async function confirmVaultLock(vaultId: string, vaultName: string): Promise<boolean> {
  let using: { chatId: string; sessions: string[] }[];
  try {
    using = (await invoke<{ chats?: { chatId: string; sessions: string[] }[] } | null>("vault_lock_chats_in_use", { vaultId }))?.chats ?? [];
  } catch (err) {
    // A lock the user asked for is never held back: the chats still pause as it locks.
    console.warn("[vault] could not check which chats use the vault before locking it", err);
    return true;
  }
  if (using.length === 0) return true;
  await useChatListStore.getState().refresh();
  const chats = using.map((c) => ({ chatId: c.chatId, title: titleOf(c.chatId), sessions: c.sessions }));
  useLockWarningStore.getState().asking?.answer(false);
  return new Promise<boolean>((resolve) => {
    const answer = (goAhead: boolean) => {
      useLockWarningStore.setState({ asking: null });
      resolve(goAhead);
    };
    useLockWarningStore.setState({ asking: { vaultName, chats, answer } });
  });
}
