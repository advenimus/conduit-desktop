import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, Set<(e: { payload: unknown }) => void>>());
vi.mock("../../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn((channel: string, handler: (e: { payload: unknown }) => void) => {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel)!.add(handler);
    return () => listeners.get(channel)?.delete(handler);
  }),
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn((_title: string, _options?: unknown) => "toast-1"), dismiss: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast }));

import NeedsYouNotices from "../NeedsYouNotices";
import { useChatStore } from "../../../stores/chatStore";
import { useTerminalChatStore } from "../../../stores/terminalChatStore";
import { useSessionStore } from "../../../stores/sessionStore";
import { getAllLeaves, useLayoutStore } from "../../../stores/layoutStore";
import { CHAT_SESSION_ID } from "../../../lib/dashboardSessions";
import { ensurePinnedTabs } from "../../../lib/openHome";
import { focusSession } from "../../../lib/focusSession";
import { useVaultStore } from "../../../stores/vaultStore";

const VAULT = { id: "v1", name: "Northwind IT" };
const RUN = {
  request_id: "q-run",
  kind: "normal",
  choices: ["once", "asset_in_chat", "deny"],
  vault: VAULT,
  agent_name: "Claude",
  chat: { id: "c1", name: "Check the disks" },
  detail: { type: "tool_call", tool: "terminal_execute", tool_class: "act", target: "web-01", summary: "df -h" },
};
const REVEAL = {
  ...RUN,
  request_id: "q-reveal",
  kind: "always_ask",
  choices: ["once", "deny"],
  detail: { type: "reveal", secret_kind: "credential", target_id: "c9", target_name: "NAS admin", owner_name: null, purpose: "log in" },
};

const initialChat = useChatStore.getState();

function emit(channel: string, payload: unknown) {
  act(() => listeners.get(channel)?.forEach((h) => h({ payload })));
}
const ask = (q: unknown) => emit("mcp:approval_request", q);

type Action = { label: string; variant?: string; onClick: () => void };
const shownActions = (): Action[] => (toast.warning.mock.calls[toast.warning.mock.calls.length - 1][1] as { actions: Action[] }).actions;

function showChatTab(chatId: string | null) {
  useChatStore.setState({ chatId });
  ensurePinnedTabs();
  focusSession(CHAT_SESSION_ID);
}

beforeEach(() => {
  listeners.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => (channel === "approval_list_pending" ? [] : true));
  Object.values(toast).forEach((fn) => fn.mockClear());
  useChatStore.setState(initialChat, true);
  useTerminalChatStore.setState({ chats: [], openId: null });
  useVaultStore.setState({ isUnlocked: true });
  useSessionStore.getState().clearAll();
  useLayoutStore.getState().resetLayout();
});

describe("an in-app notice when an agent needs the user", () => {
  it("shows when the asking chat is not on screen, with Allow once, Deny and Open chat", () => {
    showChatTab("c2");
    render(<NeedsYouNotices />);
    ask(RUN);
    expect(toast.warning).toHaveBeenCalledWith("Check the disks needs you", expect.objectContaining({ message: "Run a command on web-01?", persistent: true }));
    expect(shownActions().map((a) => a.label)).toEqual(["Allow once", "Deny", "Open chat"]);
    shownActions()[0].onClick();
    expect(invoke).toHaveBeenCalledWith("approval_respond", { request_id: "q-run", choice: "once" });
    shownActions()[1].onClick();
    expect(invoke).toHaveBeenCalledWith("approval_respond", { request_id: "q-run", choice: "deny", note: null });
  });

  it("offers only Open to answer for an always-ask question, which opens the chat", () => {
    render(<NeedsYouNotices />);
    ask(REVEAL);
    expect(shownActions().map((a) => a.label)).toEqual(["Open to answer"]);
    // Not a filled primary: it must not compete with the primary action of a dialog that may be open.
    expect(shownActions()[0].variant).toBe("default");
    act(() => shownActions()[0].onClick());
    expect(useChatStore.getState().chatId).toBe("c1");
    expect(getAllLeaves(useLayoutStore.getState().root)[0].activeSessionId).toBe(CHAT_SESSION_ID);
  });

  it("does not show when the asking chat is the one on screen", () => {
    showChatTab("c1");
    render(<NeedsYouNotices />);
    ask(RUN);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("shows when the asking chat is open but another tab is in front", () => {
    showChatTab("c1");
    useLayoutStore.getState().setActiveSessionInPane(getAllLeaves(useLayoutStore.getState().root)[0].id, "some-ssh-session");
    render(<NeedsYouNotices />);
    ask(RUN);
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  it("does not show for an external agent's question, which pops up over the window", () => {
    render(<NeedsYouNotices />);
    ask({ ...RUN, chat: null, self_declared: true });
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("goes away when the question is answered anywhere", () => {
    render(<NeedsYouNotices />);
    ask(RUN);
    emit("mcp:approval_resolved", { request_id: "q-run", answer: { choice: "once" } });
    expect(toast.dismiss).toHaveBeenCalledWith("toast-1");
  });

  it("does not notify again for questions that were already waiting when the window opened", () => {
    invoke.mockImplementation(async (channel: string) => (channel === "approval_list_pending" ? [RUN] : true));
    render(<NeedsYouNotices />);
    expect(toast.warning).not.toHaveBeenCalled();
  });
});
