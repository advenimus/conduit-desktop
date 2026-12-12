import { CHATS_PANE_WIDTH, useShellStore } from "../../../stores/shellStore";
import { IconButton } from "../../ui";
import BetaPill from "../../common/BetaPill";
import ChatList from "../../chat-list/ChatList";
import PaneHeader from "./PaneHeader";
import AccountFooter from "./AccountFooter";

export default function ChatsPane() {
  const toggleChats = useShellStore((s) => s.toggleChats);
  return (
    <aside
      aria-label="Chats"
      data-cv-shell-chats=""
      className="flex shrink-0 flex-col border-r border-divider bg-sidebar"
      style={{ width: CHATS_PANE_WIDTH }}
    >
      <PaneHeader leadsWindow>
        <span className="min-w-0 flex-1 truncate px-1.5 text-body font-semibold text-ink">Chats</span>
        <BetaPill className="mx-1" />
        <IconButton icon="sidebarHide" label="Hide chats" onClick={toggleChats} />
      </PaneHeader>
      <div className="flex min-h-0 flex-1 flex-col pt-2 [--row-surface:var(--c-sidebar)]">
        <ChatList />
      </div>
      <AccountFooter />
    </aside>
  );
}
