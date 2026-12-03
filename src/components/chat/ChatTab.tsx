import ChatView from "./ChatView";
import TerminalChatView from "./TerminalChatView";
import { useChatStore } from "../../stores/chatStore";
import { useTerminalChatStore } from "../../stores/terminalChatStore";

/**
 * The pinned Chat tab: the normal chat, and every terminal chat. All stay mounted, so a terminal
 * chat's program keeps running while another chat shows.
 */
export default function ChatTab() {
  const terminalChats = useTerminalChatStore((s) => s.chats);
  const shownTerminal = useTerminalChatStore((s) => s.openId);
  const closeTerminal = useTerminalChatStore((s) => s.close);

  return (
    <>
      <ChatView />
      {terminalChats.map((chat) => (
        <TerminalChatView
          key={chat.id}
          paneId={chat.id}
          provider={chat.provider}
          hidden={chat.id !== shownTerminal}
          onOpenAsNormalChat={() => {
            closeTerminal(chat.id);
            void useChatStore.getState().newChat().then(() => useChatStore.getState().chooseProvider(chat.provider));
          }}
        />
      ))}
    </>
  );
}
