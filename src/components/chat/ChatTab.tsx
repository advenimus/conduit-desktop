import ChatView from "./ChatView";
import TerminalChatView from "./TerminalChatView";
import ChatSessionsLayout from "../chat-sessions/ChatSessionsLayout";
import { useChatStore } from "../../stores/chatStore";
import { useTerminalChatStore } from "../../stores/terminalChatStore";

/**
 * The pinned Chat tab: the normal chat, and every terminal chat. All stay mounted, so a terminal
 * chat's program keeps running while another chat shows. The sessions the shown chat opened sit
 * beside it as sub-tabs.
 */
export default function ChatTab({ visible = true }: { visible?: boolean }) {
  const terminalChats = useTerminalChatStore((s) => s.chats);
  const shownTerminal = useTerminalChatStore((s) => s.openId);
  const closeTerminal = useTerminalChatStore((s) => s.close);
  const openChatId = useChatStore((s) => s.chatId);

  return (
    <ChatSessionsLayout chatId={shownTerminal === null ? openChatId : null} visible={visible}>
      <ChatView visible={visible} />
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
    </ChatSessionsLayout>
  );
}
