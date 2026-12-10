import { toast } from "../common/Toast";
import ConfirmDialog from "../common/ConfirmDialog";
import { useChatListStore } from "../../stores/chatListStore";
import { useChatStore } from "../../stores/chatStore";
import { useChatListUiStore } from "../../stores/chatListUiStore";
import { useOpenSessionsStore } from "../../stores/openSessionsStore";
import { useScheduledChatsStore, type ScheduledChatForm } from "../../stores/scheduledChatsStore";
import { chatSessionCount } from "../../lib/chatSessions";
import type { ChatListEntry } from "../../lib/chatGroups";
import { DeleteChatDialog, RenameChatDialog } from "./ChatDialogs";
import { ArchiveChatDialog, DeleteChatWithSessionsDialog } from "./PutAwayDialogs";
import ScheduledChatDialog from "./ScheduledChatDialog";
import { archiveChat, errorText } from "./chatActions";

async function rename(entry: ChatListEntry, name: string): Promise<void> {
  if (name === entry.title) return;
  try {
    await useChatListStore.getState().mark(entry.id, { name });
  } catch (err) {
    toast.error("Could not rename the chat", errorText(err));
  }
}

async function removeChat(entry: ChatListEntry, closeSessions?: boolean): Promise<void> {
  try {
    await useChatListStore.getState().remove(entry.id, closeSessions);
    useChatStore.getState().forget(entry.id);
    toast.success("Chat deleted");
  } catch (err) {
    toast.error("Could not delete the chat", errorText(err));
  }
}

/**
 * The dialogs of the chat list. They are mounted once, above the Chats pane and the narrow window's
 * rail, so crossing the width where the list moves between them does not close one or lose its typed text.
 */
export default function ChatListDialogs() {
  const dialog = useChatListUiStore((s) => s.dialog);
  const close = useChatListUiStore((s) => s.close);
  const openSessions = useOpenSessionsStore((s) => s.sessions);
  if (!dialog) return null;

  if (dialog.kind === "rename") {
    return <RenameChatDialog entry={dialog.entry} onRename={(name) => { close(); void rename(dialog.entry, name); }} onCancel={close} />;
  }
  if (dialog.kind === "delete") {
    const { entry } = dialog;
    const sessions = chatSessionCount(openSessions, entry.id);
    const done = (closeSessions?: boolean) => { close(); void removeChat(entry, closeSessions); };
    return sessions > 0 ? (
      <DeleteChatWithSessionsDialog entry={entry} sessions={sessions} onDelete={done} onCancel={close} />
    ) : (
      <DeleteChatDialog entry={entry} onDelete={() => done()} onCancel={close} />
    );
  }
  if (dialog.kind === "archive") {
    const { entry } = dialog;
    return (
      <ArchiveChatDialog
        entry={entry}
        sessions={chatSessionCount(openSessions, entry.id)}
        onArchive={(closeSessions) => { close(); archiveChat(entry, closeSessions); }}
        onCancel={close}
      />
    );
  }
  if (dialog.kind === "schedule") {
    const { chat } = dialog;
    const store = useScheduledChatsStore.getState;
    const save = (form: ScheduledChatForm) => (chat === null ? store().create(form) : store().update(chat.id, form));
    return <ScheduledChatDialog chat={chat} onSave={save} onClose={close} />;
  }
  const { chat } = dialog;
  const remove = async () => {
    close();
    try {
      await useScheduledChatsStore.getState().remove(chat.id);
      toast.success("Scheduled chat deleted", { message: "Its runs stay in the chat list." });
    } catch (err) {
      toast.error("Could not delete the scheduled chat", errorText(err));
    }
  };
  return (
    <ConfirmDialog
      title="Delete this scheduled chat?"
      message={`"${chat.name}" stops running. The chats of its past runs stay in the chat list.`}
      confirmLabel="Delete"
      variant="danger"
      closeOnEscape
      onConfirm={() => void remove()}
      onCancel={close}
    />
  );
}
