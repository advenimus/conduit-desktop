/** A change to one session, or a store told what it already holds, draws no other session and not the chat. */
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({ asked: [] as string[], listeners: new Map<string, () => void>() }));
vi.mock("../../../lib/electron", () => ({
  invoke: vi.fn(async (channel: string) => {
    ipc.asked.push(channel);
    return channel === "agent_activity_list" ? { status: "saved", skipped: 0, breaks: 0, page: { items: [], total: 0, hiddenLocked: 0, vaults: [], agents: [], providers: [] } } : undefined;
  }),
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn((event: string, fn: () => void) => {
    ipc.listeners.set(event, fn);
    return () => ipc.listeners.delete(event);
  }),
}));

import PaneContent from "../PaneContent";
import ChatSessionArea from "../../chat-sessions/ChatSessionArea";
import { AGENT_ACTIVITY_SESSION_ID, CHAT_SESSION_ID } from "../../../lib/dashboardSessions";
import { newTranscript } from "../../../lib/chatEvents";
import { useChatStore } from "../../../stores/chatStore";
import { useEntryStore } from "../../../stores/entryStore";
import { useLayoutStore } from "../../../stores/layoutStore";
import { useSessionStore, type Session } from "../../../stores/sessionStore";
import { useTerminalChatStore } from "../../../stores/terminalChatStore";

const drawn = { doc: 0, chat: 0 };

/** A session view reads its entry's id each time it is drawn. */
const doc = (id: string, chatId?: string): Session => ({
  id, type: "document", title: id, status: "connected", ...(chatId ? { chatId } : {}),
  get entryId() { drawn.doc += 1; return "missing"; },
});
const BUSY: Session = { id: "s-busy", type: "command", title: "zsh", status: "disconnected" };
const CHAT: Session = { id: CHAT_SESSION_ID, type: "chat", title: "Chat", status: "connected" };
const store = () => useSessionStore.getState();

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  useEntryStore.setState({ entries: [], folders: [], selectedEntryId: null });
  useTerminalChatStore.setState({ chats: [], openId: null, workingSessions: new Set(), liveSessions: new Set() });
  // The chat pane reads its provider each time it is drawn.
  const transcript = newTranscript("claude");
  useChatStore.setState({ chatId: "chat-1", transcript: { ...transcript, get provider() { drawn.chat += 1; return "claude" as const; } } });
});

/** Every session in one pane, the Chat tab in front, as the app starts. */
async function pane(...sessions: Session[]) {
  useSessionStore.setState({ sessions });
  useLayoutStore.setState({ root: { type: "leaf", id: "pane-a", sessionIds: sessions.map((s) => s.id), activeSessionId: CHAT_SESSION_ID }, focusedPaneId: "pane-a" });
  await act(async () => { render(<PaneContent paneId="pane-a" isFocused />); });
  expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
  expect(drawn.doc).toBeGreaterThan(0);
  drawn.doc = drawn.chat = 0;
}

describe("a new title of one terminal", () => {
  it("draws no other session in its pane, and not the chat", async () => {
    await pane(CHAT, BUSY, doc("s-doc"));
    act(() => store().updateSessionTitle("s-busy", "npm test"));
    expect(drawn).toEqual({ doc: 0, chat: 0 });
  });

  it("draws no other session of a chat", () => {
    useSessionStore.setState({ sessions: [{ ...BUSY, chatId: "chat-1" }, doc("s-doc", "chat-1")] });
    render(<ChatSessionArea chatId="chat-1" shown="s-doc" visible />);
    drawn.doc = 0;
    act(() => store().updateSessionTitle("s-busy", "npm test"));
    expect(drawn.doc).toBe(0);
  });
});

describe("the Agent activity tab", () => {
  it("reads the log as agents work only while it is the open tab", async () => {
    const reads = () => ipc.asked.filter((channel) => channel === "agent_activity_list").length;
    const agentActs = () => act(async () => ipc.listeners.get("agent_activity_changed")!());
    await pane(CHAT, { id: AGENT_ACTIVITY_SESSION_ID, type: "dashboard", title: "Agent activity", status: "connected" }, doc("s-doc"));
    const first = reads();
    await agentActs();
    expect(reads()).toBe(first);
    await act(async () => useLayoutStore.setState({ root: { ...useLayoutStore.getState().root, activeSessionId: AGENT_ACTIVITY_SESSION_ID } as never }));
    expect(reads()).toBe(first + 1);
    await agentActs();
    expect(reads()).toBe(first + 2);
  });
});
