import { isWorking, useChatStore, type ChatState, type Lists } from "./chatStore";
import { useWaitingStore } from "./waitingStore";

/**
 * The chats this window holds and whether each is running (a reply in flight or a message on its
 * way), as one string, so a subscriber re-renders only when that changes and not on every streamed part.
 */
function selectRunningHere(state: Pick<ChatState, "chatId" | "transcript" | "pending" | "parked">, lists: Lists): string {
  const held = Object.entries(state.parked).map(([id, slot]) => `${id}=${isWorking(id, slot, lists) ? 1 : 0}`);
  if (state.chatId !== null) held.push(`${state.chatId}=${isWorking(state.chatId, state, lists) ? 1 : 0}`);
  return held.sort().join(",");
}

function parseRunningHere(key: string): Map<string, boolean> {
  return new Map(key === "" ? [] : key.split(",").map((part) => [part.slice(0, part.lastIndexOf("=")), part.endsWith("=1")]));
}

/** Whether each chat this window holds is running, by chat id. */
export const runningHere = (): Map<string, boolean> => parseRunningHere(selectRunningHere(useChatStore.getState(), useWaitingStore.getState()));

/** As `runningHere`, kept up to date. */
export function useRunningHere(): Map<string, boolean> {
  const lists = useWaitingStore((s) => s.lists);
  return parseRunningHere(useChatStore((s) => selectRunningHere(s, { lists })));
}
