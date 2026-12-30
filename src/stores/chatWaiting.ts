// What the user does with a chat's waiting messages, and what keeps their lists in step with the chats held here.

import { invoke, listenSync, type UnlistenFn } from "../lib/electron";
import { CHAT_QUEUE_CHANNEL, WAITING_GONE, WAITING_ON_ITS_WAY, type WaitingListEnvelope } from "../lib/chatEvents";
import { errorText } from "../lib/errorText";
import { toast } from "../components/common/Toast";
import { turnOf } from "../lib/putBack";
import { withPutBack } from "./boxTexts";
import { updateSlot, useChatStore } from "./chatStore";
import { useWaitingStore, waitingIn } from "./waitingStore";

const FAILED = "Conduit could not do it.";

/** That another screen, or the agent, was first is only news; anything else went wrong. */
function tell(err: unknown): void {
  const words = errorText(err, FAILED);
  if (words === WAITING_GONE || words === WAITING_ON_ITS_WAY) toast.info(words);
  else toast.error(words);
}

/** The chats whose list could not be read, with the words the chat shows for it. */
const unread = new Map<string, string>();

export const isUnread = (chatId: string): boolean => unread.has(chatId);

/** Asks for a chat's list. One that cannot be read must not look empty, so the chat says so until it is. */
export async function readWaiting(chatId: string): Promise<void> {
  const shown = unread.get(chatId);
  const failed = await useWaitingStore.getState().load(chatId);
  if (failed !== null) {
    unread.set(chatId, failed);
    updateSlot(chatId, { sendError: failed });
    return;
  }
  unread.delete(chatId);
  const s = useChatStore.getState();
  const said = s.chatId === chatId ? s.sendError : s.parked[chatId]?.sendError;
  if (shown !== undefined && said === shown) updateSlot(chatId, { sendError: null });
}

/** Stops the reply, if one runs, and sends words just typed by themselves; false when they did not go. */
export async function sendTextNow(chatId: string, text: string): Promise<boolean> {
  updateSlot(chatId, { sendError: null });
  try {
    await invoke("chat_send_now", { chatId, text });
    return true;
  } catch (err) {
    updateSlot(chatId, { sendError: errorText(err, FAILED) });
    return false;
  }
}

/** As `sendTextNow`, for a waiting message; a chat that ended opens again for it. */
export async function sendWaitingNow(chatId: string, id: string): Promise<void> {
  updateSlot(chatId, { sendError: null });
  try {
    await invoke("chat_send_now", { chatId, id });
  } catch (err) {
    const still = waitingIn(chatId).messages.find((m) => m.id === id);
    if (still && still.state !== "sending") updateSlot(chatId, { sendError: errorText(err, FAILED) });
    else tell(err);
  }
}

/** Takes a waiting message off the list and puts its words in the chat's box, ahead of what is typed there. */
export async function editWaiting(chatId: string, id: string): Promise<void> {
  const { account } = useChatStore.getState();
  try {
    const { text } = await invoke<{ text: string }>("chat_queue_take", { chatId, id });
    if (useChatStore.getState().account === account) {
      useChatStore.setState((s) => ({
        ...withPutBack(s, chatId, { turn: turnOf(id), text }),
        ...(s.chatId === chatId ? { refill: { key: (s.refill?.key ?? 0) + 1 } } : {}),
      }));
    }
  } catch (err) {
    tell(err);
  }
}

export async function removeWaiting(chatId: string, id: string): Promise<void> {
  try {
    await invoke("chat_queue_remove", { chatId, id });
  } catch (err) {
    tell(err);
  }
}

function heldHere(): Set<string> {
  const { chatId, parked } = useChatStore.getState();
  return new Set([...Object.keys(parked), ...(chatId !== null ? [chatId] : [])]);
}

/** Feeds the lists from the main process; call once while the chat pane is mounted. */
export function listenForWaiting(): UnlistenFn {
  const stopListening = listenSync<WaitingListEnvelope>(CHAT_QUEUE_CHANNEL, ({ payload }) => {
    if (heldHere().has(payload.chatId)) useWaitingStore.getState().receive(payload);
  });
  // One rule for a deleted chat, an account that ended and a chat put away: a list goes with its chat.
  const stopFollowing = useChatStore.subscribe((s, prev) => {
    if (s.chatId === prev.chatId && s.parked === prev.parked) return;
    const held = heldHere();
    useWaitingStore.getState().keepOnly(held);
    for (const chatId of unread.keys()) if (!held.has(chatId)) unread.delete(chatId);
  });
  useWaitingStore.getState().keepOnly(heldHere());
  return () => {
    stopListening();
    stopFollowing();
  };
}
