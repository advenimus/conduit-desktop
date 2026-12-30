// What the user does with a chat's waiting messages, and what keeps their lists in step with the chats held here.

import { invoke, listenSync, type UnlistenFn } from "../lib/electron";
import { CHAT_QUEUE_CHANNEL, type WaitingListEnvelope } from "../lib/chatEvents";
import { errorText } from "../lib/errorText";
import { toast } from "../components/common/Toast";
import { draftAhead, updateSlot, useChatStore } from "./chatStore";
import { useWaitingStore, waitingIn } from "./waitingStore";

const FAILED = "Conduit could not do it.";

/** Another screen, or the agent, was first. */
const tellGone = (err: unknown) => void toast.info(errorText(err, FAILED));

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
    else tellGone(err);
  }
}

/** Takes a waiting message off the list and puts its words in the chat's box, ahead of what is typed there. */
export async function editWaiting(chatId: string, id: string): Promise<void> {
  const { account } = useChatStore.getState();
  try {
    const { text } = await invoke<{ text: string }>("chat_queue_take", { chatId, id });
    if (useChatStore.getState().account === account) useChatStore.setState((s) => draftAhead(s, chatId, text));
  } catch (err) {
    tellGone(err);
  }
}

export async function removeWaiting(chatId: string, id: string): Promise<void> {
  try {
    await invoke("chat_queue_remove", { chatId, id });
  } catch (err) {
    tellGone(err);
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
    if (s.chatId !== prev.chatId || s.parked !== prev.parked) useWaitingStore.getState().keepOnly(heldHere());
  });
  useWaitingStore.getState().keepOnly(heldHere());
  return () => {
    stopListening();
    stopFollowing();
  };
}
