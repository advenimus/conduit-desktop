import { toast } from "../common/Toast";
import { useChatListStore } from "../../stores/chatListStore";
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
