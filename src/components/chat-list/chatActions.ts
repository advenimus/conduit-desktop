import { toast } from "../common/Toast";
import { useChatListStore } from "../../stores/chatListStore";
import { useChatListUiStore } from "../../stores/chatListUiStore";
import { useOpenSessionsStore } from "../../stores/openSessionsStore";
import { chatSessionCount } from "../../lib/chatSessions";
import type { ChatListEntry } from "../../lib/chatGroups";

export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function archiveChat(entry: ChatListEntry, closeSessions?: boolean): void {
  const mark = useChatListStore.getState().mark;
  const failed = (what: string) => (err: unknown) => toast.error(`Could not ${what} the chat`, errorText(err));
  void mark(entry.id, closeSessions === undefined ? { archived: true } : { archived: true, closeSessions })
    .then(() => {
      toast.success("Chat archived", {
        message: entry.activity === "idle" ? undefined : "It stopped working.",
        actions: [{ label: "Undo", variant: "default", onClick: () => void mark(entry.id, { archived: false }).catch(failed("unarchive")) }],
      });
    })
    .catch(failed("archive"));
}

const failed = (what: string) => (err: unknown) => toast.error(`Could not ${what} the chat`, errorText(err));

export function pinChat(entry: ChatListEntry, pinned: boolean): void {
  void useChatListStore.getState().mark(entry.id, { pinned }).catch(failed(pinned ? "pin" : "unpin"));
}

/** Archiving a chat with open sessions asks first; unarchiving and a chat with none just happen. */
export function setChatArchived(entry: ChatListEntry, archived: boolean): void {
  if (!archived) {
    void useChatListStore.getState().mark(entry.id, { archived }).catch(failed("unarchive"));
    return;
  }
  if (chatSessionCount(useOpenSessionsStore.getState().sessions, entry.id) > 0) useChatListUiStore.getState().open({ kind: "archive", entry });
  else archiveChat(entry);
}

export const renameChatDialog = (entry: ChatListEntry): void => useChatListUiStore.getState().open({ kind: "rename", entry });

export const deleteChatDialog = (entry: ChatListEntry): void => useChatListUiStore.getState().open({ kind: "delete", entry });
