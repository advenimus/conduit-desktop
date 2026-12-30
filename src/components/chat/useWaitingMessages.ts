import { useEffect, useRef } from "react";
import type { WaitingList } from "../../lib/chatEvents";
import { editWaiting, listenForWaiting, removeWaiting, sendTextNow, sendWaitingNow } from "../../stores/chatWaiting";
import { isBeingSent, selectWaiting, useWaitingStore } from "../../stores/waitingStore";

export interface WaitingMessages {
  list: WaitingList;
  /** One of them is on its way to the agent. */
  sending: boolean;
  sendTextNow: (text: string) => Promise<boolean>;
  sendNow: (id: string) => Promise<void>;
  edit: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Puts the newest one back in the box; absent when there is none to take. */
  editNewest?: () => void;
}

/** The shown chat's waiting messages, and what the user can do with them. */
export function useWaitingMessages(chatId: string | null): WaitingMessages {
  useEffect(() => listenForWaiting(), []);
  useEffect(() => {
    if (chatId !== null) void useWaitingStore.getState().load(chatId);
  }, [chatId]);
  const list = useWaitingStore(selectWaiting(chatId));
  // A key held down would take the next one before the first is in the box.
  const taking = useRef(false);
  const here = chatId ?? "";
  const [newest] = list.messages.filter((m) => m.state !== "sending").slice(-1);
  const editNewest = () => {
    if (!newest || taking.current) return;
    taking.current = true;
    void editWaiting(here, newest.id).finally(() => (taking.current = false));
  };
  return {
    list,
    sending: isBeingSent(list),
    sendTextNow: (text) => sendTextNow(here, text),
    sendNow: (id) => sendWaitingNow(here, id),
    edit: (id) => editWaiting(here, id),
    remove: (id) => removeWaiting(here, id),
    editNewest: newest ? editNewest : undefined,
  };
}
