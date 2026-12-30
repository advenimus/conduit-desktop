import { CHATS_PANE_WIDTH, useShellStore } from "../../../stores/shellStore";
import { IconButton } from "@conduit/design-system";
import ChatList from "../../chat-list/ChatList";
import PaneHeader from "./PaneHeader";
import AccountFooter from "./AccountFooter";

export default function ChatsPane() {
  const toggleChats = useShellStore((s) => s.toggleChats);
  return (
    <aside
      aria-label="Chats"
      data-cv-shell-chats=""
      className="flex shrink-0 flex-col border-r border-hairline bg-canvas"
      style={{ width: CHATS_PANE_WIDTH }}
    >
      <PaneHeader leadsWindow>
        <span className="min-w-0 flex-1 truncate px-2 text-body font-semibold text-ink">Chats</span>
        <IconButton icon="sidebarHide" label="Hide chats" onClick={toggleChats} />
      </PaneHeader>
      <div className="flex min-h-0 flex-1 flex-col pt-2 [--row-surface:var(--c-canvas)]">
        <ChatList />
      </div>
      <AccountFooter />
    </aside>
  );
}
