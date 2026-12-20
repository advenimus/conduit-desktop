/** A session a chat opens lives in that chat's tab as a sub-tab, never in a pane, until it is popped out. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const pushed = new Map<string, (payload: unknown) => void>();
vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});
const openChat = vi.fn(async (_chatId: string) => {});
vi.mock("../chatStore", () => ({ useChatStore: { getState: () => ({ openChat }) } }));

const { SESSION_AGENT_OPENED_EVENT, useSessionStore, watchAgentOpenedSessions } = await import("../sessionStore");
const { getAllLeaves, useLayoutStore } = await import("../layoutStore");
const { CHAT_SESSION_ID } = await import("../../lib/dashboardSessions");
const { useVaultStore } = await import("../vaultStore");
const { ensurePinnedTabs } = await import("../../lib/openHome");
const { useOpenSessionsStore } = await import("../openSessionsStore");
const { CHAT_SHARE_DEFAULT, clampChatShare, chatSessionsOf, shownChatSession, useChatSessionTabsStore, watchChatOwnedSessions } = await import("../chatSessionTabsStore");
const { chatToMoveBackTo, moveSessionBackToChat, popOutSession, showSession } = await import("../../lib/showSession");

const layout = () => useLayoutStore.getState();
const sessions = () => useSessionStore.getState();
const firstPane = () => getAllLeaves(layout().root)[0];
const placed = () => getAllLeaves(layout().root).flatMap((leaf) => leaf.sessionIds);
const opened = (payload: unknown) => pushed.get(SESSION_AGENT_OPENED_EVENT)?.(payload);

const SHELL = { id: "s-1", type: "local_shell" as const, title: "Terminal", status: "connected" as const, chatId: "chat-1" };

let stop: () => void;

beforeEach(() => {
  pushed.clear();
  openChat.mockClear();
  window.electron = {
    platform: "darwin",
    invoke: vi.fn(async () => null),
    send: vi.fn(),
    on: vi.fn((channel: string, cb: (payload: unknown) => void) => {
      pushed.set(channel, cb);
      return () => pushed.delete(channel);
    }),
    removeListener: vi.fn(),
  };
  sessions().clearAll();
  layout().resetLayout();
  useOpenSessionsStore.setState({ sessions: [] });
  useChatSessionTabsStore.setState({ shownByChat: {}, collapsed: new Set() });
  useVaultStore.setState({ isUnlocked: true });
  ensurePinnedTabs();
  layout().setActiveSessionInPane(firstPane().id, CHAT_SESSION_ID);
  stop = watchAgentOpenedSessions();
  return () => stop();
});

describe("a session a chat's agent opens", () => {
  it.each(["ssh", "rdp", "vnc", "local_shell"])("becomes a %s sub-tab of that chat, in no pane, and the chat stays the open tab", (type) => {
    opened({ sessionId: "s-agent", type, title: "box", chatId: "chat-1" });

    expect(sessions().sessions.find((s) => s.id === "s-agent")).toMatchObject({ type, chatId: "chat-1" });
    expect(placed()).not.toContain("s-agent");
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
    expect(sessions().activeSessionId).toBe(CHAT_SESSION_ID);
    expect(window.electron.invoke).not.toHaveBeenCalledWith("web_session_hide_all");
  });

  it("from an outside agent still gets a tab behind the open one", () => {
    opened({ sessionId: "s-out", type: "ssh", title: "nas-01", chatId: null });
    expect(sessions().sessions.find((s) => s.id === "s-out")?.chatId).toBeUndefined();
    expect(firstPane().sessionIds).toContain("s-out");
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
  });

  it("with no tab event (an agent's web page) becomes a sub-tab from the open-sessions list", () => {
    const unwatch = watchChatOwnedSessions();
    useOpenSessionsStore.setState({
      sessions: [
        { sessionId: "s-web", name: "portal", connectionType: "web", vault: null, entryId: null, openedBy: { kind: "chat", chatId: "chat-1", name: "Patch" }, takenOver: false },
        { sessionId: "s-cmd", name: "backup", connectionType: "command", vault: null, entryId: null, openedBy: { kind: "chat", chatId: "chat-1", name: "Patch" }, takenOver: false },
        { sessionId: "s-ext", name: "other", connectionType: "web", vault: null, entryId: null, openedBy: { kind: "external_agent", name: null }, takenOver: false },
      ],
    });
    unwatch();

    expect(sessions().sessions.find((s) => s.id === "s-web")).toMatchObject({ type: "web", title: "portal", chatId: "chat-1" });
    expect(sessions().sessions.some((s) => s.id === "s-cmd" || s.id === "s-ext")).toBe(false);
    expect(placed()).not.toContain("s-web");
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
  });
});

describe("pop out", () => {
  it("moves a chat's session into a tab of its own and brings that tab forward", () => {
    sessions().addSession(SHELL, { activate: false });
    expect(placed()).not.toContain("s-1");

    popOutSession("s-1");

    expect(sessions().sessions.find((s) => s.id === "s-1")?.chatId).toBeUndefined();
    expect(firstPane().sessionIds).toContain("s-1");
    expect(firstPane().activeSessionId).toBe("s-1");
    expect(sessions().activeSessionId).toBe("s-1");
  });
});

describe("move back to chat", () => {
  const owned = { sessionId: "s-1", name: "Terminal", connectionType: "local_shell", vault: null, entryId: null, openedBy: { kind: "chat", chatId: "chat-1", name: "Patch" }, takenOver: false } as const;

  it("puts a popped-out session back as its chat's sub-tab, out of its pane, and shows it there", () => {
    useOpenSessionsStore.setState({ sessions: [owned] });
    sessions().addSession(SHELL, { activate: false });
    popOutSession("s-1");
    expect(chatToMoveBackTo("s-1")).toBe("chat-1");

    moveSessionBackToChat("s-1", "chat-1");

    expect(sessions().sessions.find((s) => s.id === "s-1")?.chatId).toBe("chat-1");
    expect(placed()).not.toContain("s-1");
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
    expect(useChatSessionTabsStore.getState().shownByChat["chat-1"]).toBe("s-1");
    expect(openChat).toHaveBeenCalledWith("chat-1");
    expect(chatToMoveBackTo("s-1")).toBeNull();
  });

  it("is offered only for a chat's session that has a tab of its own", () => {
    useOpenSessionsStore.setState({ sessions: [owned, { ...owned, sessionId: "s-mine", openedBy: { kind: "manual" } }] });
    sessions().addSession(SHELL, { activate: false });
    sessions().addSession({ id: "s-mine", type: "ssh", title: "nas", status: "connected" }, { activate: false });
    expect(chatToMoveBackTo("s-1")).toBeNull();
    expect(chatToMoveBackTo("s-mine")).toBeNull();
    expect(chatToMoveBackTo("s-none")).toBeNull();
  });
});

describe("a closed session", () => {
  it("forgets the shown sub-tab once that session closes", () => {
    sessions().addSession(SHELL, { activate: false });
    useChatSessionTabsStore.getState().show("chat-1", "s-1");
    sessions().removeSession("s-1");
    expect(useChatSessionTabsStore.getState().shownByChat["chat-1"]).toBeNull();
  });
});

describe("showSession", () => {
  it("opens a chat's tab on the session's sub-tab", () => {
    sessions().addSession(SHELL, { activate: false });
    layout().setActiveSessionInPane(firstPane().id, firstPane().sessionIds[1]);

    expect(showSession("s-1")).toBe(true);

    expect(openChat).toHaveBeenCalledWith("chat-1");
    expect(useChatSessionTabsStore.getState().shownByChat["chat-1"]).toBe("s-1");
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
  });

  it("focuses the tab of a session with one", () => {
    sessions().addSession({ id: "s-2", type: "ssh", title: "nas", status: "connected" }, { activate: false });
    expect(showSession("s-2")).toBe(true);
    expect(firstPane().activeSessionId).toBe("s-2");
    expect(showSession("s-none")).toBe(false);
  });
});

describe("the shown sub-tab", () => {
  const list = [
    { ...SHELL, id: "a" },
    { ...SHELL, id: "b" },
    { ...SHELL, id: "c", chatId: "chat-2" },
  ];

  it("lists only the chat's own sessions", () => {
    expect(chatSessionsOf(list, "chat-1").map((s) => s.id)).toEqual(["a", "b"]);
    expect(chatSessionsOf(list, null)).toEqual([]);
  });

  it("is the chosen one while it is open, else the first in a wide tab and the chat in a narrow one", () => {
    const own = chatSessionsOf(list, "chat-1");
    expect(shownChatSession(own, "b", true)).toBe("b");
    expect(shownChatSession(own, "gone", true)).toBe("a");
    expect(shownChatSession(own, null, true)).toBe("a");
    expect(shownChatSession(own, null, false)).toBeNull();
    expect(shownChatSession(own, "b", false)).toBe("b");
    expect(shownChatSession([], null, true)).toBeNull();
  });
});

describe("the chat's share of a split tab", () => {
  it("reads a missing or broken saved value as the default, and keeps both sides usable", async () => {
    localStorage.removeItem("conduit:chat-sessions-share");
    vi.resetModules();
    expect((await import("../chatSessionTabsStore")).useChatSessionTabsStore.getState().chatShare).toBe(CHAT_SHARE_DEFAULT);
    localStorage.setItem("conduit:chat-sessions-share", "wide");
    vi.resetModules();
    expect((await import("../chatSessionTabsStore")).useChatSessionTabsStore.getState().chatShare).toBe(CHAT_SHARE_DEFAULT);
    localStorage.setItem("conduit:chat-sessions-share", "0.6");
    vi.resetModules();
    expect((await import("../chatSessionTabsStore")).useChatSessionTabsStore.getState().chatShare).toBe(0.6);
    localStorage.removeItem("conduit:chat-sessions-share");
    expect(clampChatShare(0.01)).toBe(0.25);
    expect(clampChatShare(2)).toBe(0.75);
  });
});
