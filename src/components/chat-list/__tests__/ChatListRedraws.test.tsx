/** The chat list draws again only the rows whose own content changed. */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatListItem } from "../../../stores/chatListStore";

const main = vi.hoisted(() => ({ chats: [] as unknown[] }));
vi.mock("../../../lib/electron", () => ({
  // Every answer crosses from the main process, so it is made of new objects each time.
  invoke: vi.fn(async (channel: string) => (channel === "chat_list" ? structuredClone({ status: "saved", damaged: 0, chats: main.chats }) : undefined)),
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn(() => () => undefined),
}));

import ChatList from "../ChatList";
import { sameRow } from "../sameRow";
import { useChatListStore } from "../../../stores/chatListStore";
import { useChatStore } from "../../../stores/chatStore";
import { useOpenSessionsStore } from "../../../stores/openSessionsStore";
import { useSessionStore } from "../../../stores/sessionStore";
import { useTerminalChatStore } from "../../../stores/terminalChatStore";

const NOW = new Date(2026, 11, 3, 15, 0).getTime();
const CHATS = 30;
const initialChat = useChatStore.getState();
const initialList = useChatListStore.getState();

const item = (n: number, more: Partial<ChatListItem> = {}): ChatListItem => ({
  chatId: `chat-${n}`, provider: "claude", title: `Chat ${n}`, createdAt: NOW, updatedAt: NOW - n * 60_000, pinned: false, archived: false, live: false, running: false, paused: false, ...more,
});

/** Each quiet row of today writes its time once a draw, so the times written are the rows drawn. */
let rowsDrawn: ReturnType<typeof vi.spyOn>;
/** A session's row reads the session's kind each time it is drawn. */
const sessionRows = { own: 0, nested: 0 };
const row = (n: number) => document.querySelector<HTMLElement>(`[data-cv-chat-entry="chat-${n}"]`)!;
const listAgain = () => act(() => useChatListStore.getState().refresh());

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  main.chats = Array.from({ length: CHATS }, (_, n) => item(n));
  useChatStore.setState(initialChat, true);
  useChatListStore.setState(initialList, true);
  useTerminalChatStore.setState({ chats: [], openId: null });
  useSessionStore.getState().clearAll();
  useSessionStore.getState().addSession({ id: "s-own", type: "local_shell", title: "zsh", status: "connected" }, { activate: false });
  useSessionStore.getState().addSession({ id: "s-chat", type: "local_shell", title: "claude", status: "connected", chatId: "chat-3" }, { activate: false });
  const opened = { name: "zsh", vault: null, entryId: null, takenOver: false };
  useOpenSessionsStore.setState({
    sessions: [
      { ...opened, get connectionType() { sessionRows.own += 1; return "local_shell"; }, sessionId: "s-own", openedBy: { kind: "manual" } },
      { ...opened, get connectionType() { sessionRows.nested += 1; return "local_shell"; }, sessionId: "s-chat", openedBy: { kind: "chat", chatId: "chat-3", name: "Chat 3" } },
    ],
  });
  render(<ChatList />);
  await waitFor(() => expect(document.querySelectorAll("[data-cv-chat-row]")).toHaveLength(CHATS));
  sessionRows.own = sessionRows.nested = 0;
  rowsDrawn = vi.spyOn(Date.prototype, "toLocaleTimeString");
});

afterEach(() => {
  rowsDrawn.mockRestore();
  vi.useRealTimers();
  useOpenSessionsStore.setState({ sessions: [] });
});

describe("a new terminal title", () => {
  it("shows on its session and draws no chat row", () => {
    act(() => useSessionStore.getState().updateSessionTitle("s-own", "npm test"));
    expect(screen.getByText("npm test")).toBeInTheDocument();
    act(() => useSessionStore.getState().updateSessionTitle("s-chat", "Fixing the build"));
    expect(screen.getByText("Fixing the build")).toBeInTheDocument();
    expect(rowsDrawn).not.toHaveBeenCalled();
  });

  it("does not make the list sort its chats again", () => {
    let looked = 0;
    act(() => useChatListStore.setState({ items: [{ ...item(0), get pinned() { looked += 1; return false; } }] }));
    expect(looked).toBeGreaterThan(0);
    looked = 0;
    act(() => useSessionStore.getState().updateSessionTitle("s-own", "npm test"));
    expect(looked).toBe(0);
  });

  it("draws no session row but its own, and neither does a chat that changed", async () => {
    act(() => useSessionStore.getState().updateSessionTitle("s-own", "npm test"));
    expect(sessionRows).toEqual({ own: 1, nested: 0 });
    act(() => useSessionStore.getState().updateSessionTitle("s-chat", "Fixing the build"));
    expect(sessionRows).toEqual({ own: 1, nested: 1 });
    main.chats = main.chats.map((chat, n) => (n === 4 ? item(4, { title: "Renamed" }) : chat));
    await listAgain();
    expect(sessionRows).toEqual({ own: 1, nested: 1 });
  });
});

describe("the list read again", () => {
  it("draws only the row of the chat whose turn ended", async () => {
    main.chats = main.chats.map((chat, n) => (n === 4 ? item(4, { updatedAt: NOW }) : chat));
    await listAgain();
    expect(within(row(4)).getByText(new Date(NOW).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }))).toBeInTheDocument();
    // One for the row, one for the line above.
    expect(rowsDrawn).toHaveBeenCalledTimes(2);
  });

  it("changes nothing when no chat changed", async () => {
    const changes = vi.fn();
    const unsubscribe = useChatListStore.subscribe(changes);
    await listAgain();
    unsubscribe();
    expect(changes).not.toHaveBeenCalled();
  });

  it("takes in a chat that came, one that went and a new order", async () => {
    main.chats = [item(99, { updatedAt: NOW }), ...main.chats.slice(1).reverse()];
    await listAgain();
    expect(useChatListStore.getState().items.map((i) => i.chatId)).toEqual(main.chats.map((c) => (c as ChatListItem).chatId));
    expect(row(99)).toBeInTheDocument();
    expect(row(0)).toBeNull();
    main.chats = main.chats.slice(0, -1);
    await listAgain();
    expect(row(1)).toBeNull();
  });
});

describe("a row's own change", () => {
  it.each([
    ["its title", { title: "Renamed" }, () => expect(within(row(4)).getByText("Renamed")).toBeInTheDocument()],
    ["its pin", { pinned: true }, () => expect(within(row(4)).getByRole("button", { name: "Unpin" })).toBeInTheDocument()],
    ["a reply that runs", { running: true }, () => expect(within(row(4)).getByLabelText("Running")).toBeInTheDocument()],
    ["a pause", { paused: true }, () => expect(within(row(4)).getByText("Paused")).toBeInTheDocument()],
  ])("shows at once: %s", async (_what, change, shows) => {
    main.chats = main.chats.map((chat, n) => (n === 4 ? item(4, change) : chat));
    await listAgain();
    shows();
  });

  it("shows at once: a session it opened, and one that closed", () => {
    const [own, nested] = useOpenSessionsStore.getState().sessions;
    const under = (n: number) => document.querySelector(`[data-cv-chat-sessions-of="chat-${n}"]`);
    act(() => useOpenSessionsStore.setState({ sessions: [own, nested, { ...nested, sessionId: "s-new", openedBy: { kind: "chat", chatId: "chat-5", name: "Chat 5" } }] }));
    expect(under(5)).toHaveTextContent("1 open session");
    act(() => useOpenSessionsStore.setState({ sessions: [own] }));
    expect(under(5)).toBeNull();
    expect(under(3)).toBeNull();
    expect(rowsDrawn).not.toHaveBeenCalled();
  });

  it("draws two rows when another chat is opened", () => {
    act(() => useChatStore.setState({ chatId: "chat-4" }));
    rowsDrawn.mockClear();
    act(() => useChatStore.setState({ chatId: "chat-6" }));
    expect(document.querySelector("[data-cv-chat-open]")).toHaveAttribute("data-cv-chat-entry", "chat-6");
    expect(rowsDrawn).toHaveBeenCalledTimes(2);
  });

  it("says Yesterday once the day is over, with nothing else going on", () => {
    vi.setSystemTime(NOW + 24 * 3_600_000);
    act(() => vi.advanceTimersByTime(60_000));
    expect(within(row(4)).getByText("Yesterday")).toBeInTheDocument();
  });
});

describe("sameRow", () => {
  const entry = { id: "chat-1", title: "Chat 1" };

  it("takes a copy for the same, and sees a field that changed and a prop that came or went", () => {
    expect(sameRow({ entry, open: false }, { entry: { ...entry }, open: false })).toBe(true);
    expect(sameRow({ entry, open: false }, { entry: { ...entry, title: "Renamed" }, open: false })).toBe(false);
    expect(sameRow({ entry }, { entry, query: "nas" })).toBe(false);
    expect(sameRow({ entry, query: "nas" }, { entry })).toBe(false);
  });
});
