import { create } from "zustand";
import { invoke, listenSync, type UnlistenFn } from "../lib/electron";
import { SCHEDULED_CHANGED_EVENT, type ScheduledChatView } from "../../electron/services/scheduled/scheduled-view";
import type { ScheduleTiming } from "../../electron/services/scheduled/schedule-timing";
import type { ApprovalMode, ChatProvider } from "../lib/chatEvents";

export type ScheduledChat = ScheduledChatView;

/** A scheduled chat's setup as the window sends it: `reach` is "all" or the ids of the chosen vaults. */
export interface ScheduledChatForm {
  name: string;
  instructions: string;
  provider: ChatProvider;
  model: string | null;
  approvalMode: ApprovalMode;
  reach: "all" | string[];
  timing: ScheduleTiming | { kind: "hours"; every: number };
}

interface ScheduledChatsState {
  items: ScheduledChat[];
  refresh: () => Promise<void>;
  create: (form: ScheduledChatForm) => Promise<void>;
  update: (id: string, form: ScheduledChatForm) => Promise<void>;
  setPaused: (id: string, paused: boolean) => Promise<void>;
  /** Starts a run at once; resolves to its chat. */
  runNow: (id: string) => Promise<string>;
  remove: (id: string) => Promise<void>;
}

let refreshes = 0;

/** The signed-in account's scheduled chats as the main process lists them. Changes reject with a message for the user. */
export const useScheduledChatsStore = create<ScheduledChatsState>((set, get) => ({
  items: [],

  refresh: async () => {
    const asked = ++refreshes;
    try {
      const answer = await invoke<{ scheduled?: ScheduledChat[] } | null>("scheduled_list");
      if (asked === refreshes && Array.isArray(answer?.scheduled)) set({ items: answer.scheduled });
    } catch (err) {
      console.warn("[scheduled] could not list the scheduled chats", err);
    }
  },

  create: async (form) => {
    await invoke("scheduled_create", { ...form });
    await get().refresh();
  },

  update: async (id, form) => {
    await invoke("scheduled_update", { id, ...form });
    await get().refresh();
  },

  setPaused: async (id, paused) => {
    await invoke("scheduled_set_paused", { id, paused });
    await get().refresh();
  },

  runNow: async (id) => {
    const { chatId } = await invoke<{ chatId: string }>("scheduled_run_now", { id });
    await get().refresh();
    return chatId;
  },

  remove: async (id) => {
    await invoke("scheduled_delete", { id });
    await get().refresh();
  },
}));

/** Lists the scheduled chats again whenever the main process says they changed or a run started. */
export function listenForScheduledChanges(): UnlistenFn {
  return listenSync<void>(SCHEDULED_CHANGED_EVENT, () => void useScheduledChatsStore.getState().refresh());
}
