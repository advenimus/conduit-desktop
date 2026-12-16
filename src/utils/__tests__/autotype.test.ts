/** Auto-type types into the session the user is looking at: a tab, or the shown sub-tab of the open chat. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async (_channel: string, _args?: unknown) => null));
vi.mock("../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));

import { getTypeableActiveSession, typeIntoActiveSession } from "../autotype";
import { useSessionStore } from "../../stores/sessionStore";
import { getAllLeaves, useLayoutStore } from "../../stores/layoutStore";
import { useChatStore } from "../../stores/chatStore";
import { useTerminalChatStore } from "../../stores/terminalChatStore";
import { useChatSessionTabsStore } from "../../stores/chatSessionTabsStore";
import { useVaultStore } from "../../stores/vaultStore";
import { ensurePinnedTabs } from "../../lib/openHome";
import { CHAT_SESSION_ID } from "../../lib/dashboardSessions";

const pane = () => getAllLeaves(useLayoutStore.getState().root)[0];
const showTab = (id: string) => useLayoutStore.getState().setActiveSessionInPane(pane().id, id);

beforeEach(() => {
  invoke.mockClear();
  useSessionStore.getState().clearAll();
  useLayoutStore.getState().resetLayout();
  useVaultStore.setState({ isUnlocked: true });
  ensurePinnedTabs();
  useChatStore.setState({ chatId: "chat-1" });
  useTerminalChatStore.setState({ chats: [], openId: null });
  useChatSessionTabsStore.setState({ shownByChat: {}, wide: true });
  const add = useSessionStore.getState().addSession;
  add({ id: "s-tab", type: "ssh", title: "nas", status: "connected" }, { activate: false });
  add({ id: "s-a", type: "rdp", title: "dc", status: "connected", chatId: "chat-1" }, { activate: false });
  add({ id: "s-b", type: "local_shell", title: "Terminal", status: "connected", chatId: "chat-1" }, { activate: false });
  add({ id: "s-other", type: "ssh", title: "web", status: "connected", chatId: "chat-2" }, { activate: false });
});

describe("the session auto-type types into", () => {
  it("is the open tab when it is a session", () => {
    showTab("s-tab");
    expect(getTypeableActiveSession()?.id).toBe("s-tab");
  });

  it("is the open chat's shown sub-tab while the Chat tab is open", () => {
    showTab(CHAT_SESSION_ID);
    expect(getTypeableActiveSession()?.id).toBe("s-a");
    useChatSessionTabsStore.getState().show("chat-1", "s-b");
    expect(getTypeableActiveSession()?.id).toBe("s-b");
  });

  it("is none while the chat itself shows", () => {
    showTab(CHAT_SESSION_ID);
    useChatSessionTabsStore.setState({ wide: false });
    expect(getTypeableActiveSession()).toBeNull();
    useChatSessionTabsStore.setState({ wide: true });
    useTerminalChatStore.setState({ chats: [{ id: "t-1", provider: "claude", startedAt: 0, working: false, live: false }], openId: "t-1" });
    expect(getTypeableActiveSession()).toBeNull();
    useTerminalChatStore.setState({ chats: [], openId: null });
    useChatStore.setState({ chatId: null });
    expect(getTypeableActiveSession()).toBeNull();
  });

  it("types into the shown sub-tab", async () => {
    vi.useFakeTimers();
    showTab(CHAT_SESSION_ID);
    useChatSessionTabsStore.getState().show("chat-1", "s-b");
    const typed = typeIntoActiveSession("hunter2");
    await vi.advanceTimersByTimeAsync(2000);
    await typed;
    vi.useRealTimers();
    expect(invoke).toHaveBeenCalledWith("terminal_write", { sessionId: "s-b", data: [...new TextEncoder().encode("hunter2")] });
  });
});
