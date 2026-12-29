import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "../../lib/electron";
import { notifyLayoutChanged } from "../../lib/native-freeze";
import { useSessionStore } from "../../stores/sessionStore";
import { chatSessionsOf, shownChatSession, useChatSessionTabsStore } from "../../stores/chatSessionTabsStore";
import { cx } from "@conduit/design-system";
import ChatSessionArea from "./ChatSessionArea";
import ChatSessionStrip from "./ChatSessionStrip";
import ChatSplitHandle from "./ChatSplitHandle";

/** Under this width the chat and a session cannot sit side by side, so they take turns. */
export const CHAT_SIDE_BY_SIDE_MIN_WIDTH = 760;

/** The width the box last had on screen, null until it had one. Behind another tab it has none, which says nothing about its width. */
function useWidth(ref: React.RefObject<HTMLDivElement | null>, visible: boolean): number | null {
  const [width, setWidth] = useState<number | null>(null);
  const measure = useCallback(() => {
    const now = ref.current?.getBoundingClientRect().width ?? 0;
    if (now > 0) setWidth(now);
  }, [ref]);
  // Also as the tab comes to the front, so it is never painted for the width it had before.
  useLayoutEffect(measure, [measure, visible]);
  useLayoutEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, measure]);
  return width;
}

interface ChatSessionsLayoutProps {
  /** The chat the tab shows; null for a new chat or a terminal chat, which own no sessions. */
  chatId: string | null;
  /** The Chat tab is its pane's open tab and that pane has focus. */
  visible: boolean;
  /** The chat itself. */
  children: ReactNode;
}

/**
 * The Chat tab: the chat, and beside it the sessions that chat opened, as sub-tabs. A chat with no
 * sessions fills the tab. A narrow tab shows one at a time, the chat first in the strip.
 */
export default function ChatSessionsLayout({ chatId, visible, children }: ChatSessionsLayoutProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const width = useWidth(rootRef, visible);
  const wide = width !== null && width >= CHAT_SIDE_BY_SIDE_MIN_WIDTH;
  const sessions = useSessionStore((s) => s.sessions);
  const own = useMemo(() => chatSessionsOf(sessions, chatId), [sessions, chatId]);
  const chosen = useChatSessionTabsStore((s) => (chatId ? s.shownByChat[chatId] : null));
  const chatShare = useChatSessionTabsStore((s) => s.chatShare);
  const shown = shownChatSession(own, chosen, wide);
  const hasSessions = own.length > 0;
  const sideBySide = wide && hasSessions;
  const chatHidden = !wide && shown !== null;
  const areaShown = hasSessions && (wide || shown !== null);

  useEffect(() => useChatSessionTabsStore.getState().setWide(wide), [wide]);

  // Native views follow their box: tell them when the split moves or the area comes or goes.
  useEffect(() => notifyLayoutChanged(), [sideBySide, areaShown, chatShare, shown]);

  const show = (sessionId: string | null) => {
    if (!chatId || sessionId === shown) return;
    invoke("web_session_hide_all").catch(() => {});
    useChatSessionTabsStore.getState().show(chatId, sessionId);
  };

  const strip = <ChatSessionStrip sessions={own} shown={shown} onShow={show} withChat={!wide} />;
  return (
    <div
      ref={rootRef}
      data-cv-chat-layout={!hasSessions ? "chat" : wide ? "side-by-side" : "one-at-a-time"}
      className={cx("flex h-full min-h-0 w-full min-w-0", wide ? "flex-row" : "flex-col")}
    >
      {!wide && hasSessions && strip}
      <div
        data-cv-chat-column=""
        hidden={chatHidden}
        // A pane can be dragged narrower than a chat can be read; the chat is then cut off and not squeezed.
        className="flex min-h-0 min-w-0 flex-col overflow-x-clip"
        style={sideBySide ? { flex: `0 0 ${chatShare * 100}%` } : { flex: "1 1 0%" }}
      >
        {children}
      </div>
      {sideBySide && <ChatSplitHandle containerRef={rootRef} />}
      <div
        data-cv-chat-sessions={chatId ?? ""}
        hidden={!areaShown}
        className={cx("flex min-h-0 min-w-0 flex-1 flex-col bg-sheet", sideBySide && "border-l border-hairline")}
      >
        {sideBySide && strip}
        <ChatSessionArea chatId={chatId} shown={shown} visible={visible && areaShown} />
      </div>
    </div>
  );
}
