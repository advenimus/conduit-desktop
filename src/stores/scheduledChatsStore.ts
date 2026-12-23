import { create } from "zustand";
import { invoke, listenSync, type UnlistenFn } from "../lib/electron";
import { SCHEDULED_CHANGED_EVENT, type ScheduledChatView } from "../../electron/services/scheduled/scheduled-view";
import type { ScheduleTiming } from "../../electron/services/scheduled/schedule-timing";
import type { ApprovalMode, ChatProvider } from "../lib/chatEvents";
import type { ChatEffort } from "../lib/chatContext";
import { unlockWaitText, waitsOnUnlock } from "../../electron/services/scheduled/run-notes";
import { toast } from "../components/common/Toast";

export type ScheduledChat = ScheduledChatView;

/** saved: kept encrypted on this computer. not_saved: no secure storage here. unreadable: the saved ones can't be opened. */
export type ScheduledSaving = "saved" | "not_saved" | "unreadable" | "write_failed";

/** A scheduled chat's setup as the window sends it: `reach` is "all" or the ids of the chosen vaults. */
export interface ScheduledChatForm {
  name: string;
  instructions: string;
  provider: ChatProvider;
  model: string | null;
  effort: ChatEffort | null;
  approvalMode: ApprovalMode;
  reach: "all" | string[];
  memoryOff: boolean;
  timing: ScheduleTiming | { kind: "hours"; every: number };
}

interface ScheduledChatsState {
  items: ScheduledChat[];
  /** null until first listed. */
  saving: ScheduledSaving | null;
  refresh: () => Promise<void>;
  /** Only while unreadable: deletes the saved scheduled chats no key opens and saves the ones made since. */
  startOver: () => Promise<void>;
  create: (form: ScheduledChatForm) => Promise<void>;
  update: (id: string, form: ScheduledChatForm) => Promise<void>;
  setPaused: (id: string, paused: boolean) => Promise<void>;
  /** Starts a run at once; resolves to its chat. */
  runNow: (id: string) => Promise<string>;
  remove: (id: string) => Promise<void>;
  /** The signed-in account ended: its scheduled chats go, and a list still on its way is dropped. */
  endAccount: () => void;
}

let refreshes = 0;
/** The scheduled chats whose due run waited for an unlock when last listed, so each wait is told once. */
let waitingOnUnlock = new Set<string>();

/** Tells the user of each run that has started waiting for an unlock since the last list. */
function tellUnlockWaits(items: readonly ScheduledChat[]): void {
  const now = new Set<string>();
  for (const chat of items) {
    if (!waitsOnUnlock(chat.waiting)) continue;
    now.add(chat.id);
    if (waitingOnUnlock.has(chat.id)) continue;
    const { title, body } = unlockWaitText(chat.name, chat.waiting);
    toast.warning(title, body);
  }
  waitingOnUnlock = now;
}

/** The signed-in account's scheduled chats as the main process lists them. Changes reject with a message for the user. */
export const useScheduledChatsStore = create<ScheduledChatsState>((set, get) => ({
  items: [],
  saving: null,

  refresh: async () => {
    const asked = ++refreshes;
    try {
      const answer = await invoke<{ scheduled?: ScheduledChat[]; saving?: ScheduledSaving } | null>("scheduled_list");
      if (asked !== refreshes || !Array.isArray(answer?.scheduled)) return;
      set({ items: answer.scheduled, saving: answer.saving ?? null });
      tellUnlockWaits(answer.scheduled);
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

  startOver: async () => {
    await invoke("scheduled_start_over");
    await get().refresh();
  },

  remove: async (id) => {
    await invoke("scheduled_delete", { id });
    await get().refresh();
  },

  endAccount: () => {
    refreshes += 1;
    waitingOnUnlock = new Set();
    set({ items: [], saving: null });
  },
}));

/** Lists the scheduled chats again whenever the main process says they changed or a run started. */
export function listenForScheduledChanges(): UnlistenFn {
  return listenSync<void>(SCHEDULED_CHANGED_EVENT, () => void useScheduledChatsStore.getState().refresh());
}
