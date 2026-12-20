/** A chat's open sessions sit under it in the Chats list; sessions of no listed chat sit in Open sessions at the top. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatListItem } from "../../../stores/chatListStore";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast }));

import ChatList from "../ChatList";
import { useChatListStore } from "../../../stores/chatListStore";
import { useChatStore } from "../../../stores/chatStore";
import { useChatListUiStore } from "../../../stores/chatListUiStore";
import { useTerminalChatStore } from "../../../stores/terminalChatStore";
import { useSessionStore } from "../../../stores/sessionStore";
import { getAllLeaves, useLayoutStore } from "../../../stores/layoutStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useOpenSessionsStore, type OpenSession } from "../../../stores/openSessionsStore";
import { useChatSessionTabsStore } from "../../../stores/chatSessionTabsStore";
import { CHAT_SESSION_ID } from "../../../lib/dashboardSessions";

const NOW = new Date(2026, 11, 3, 15, 0).getTime();
const PATCH = "chat-patch";
const BACKUPS = "chat-backups";

function item(chatId: string, title: string, more: Partial<ChatListItem> = {}): ChatListItem {
  return { chatId, provider: "claude", title, createdAt: NOW, updatedAt: NOW, pinned: false, archived: false, live: false, running: false, paused: false, ...more };
}

function open(sessionId: string, name: string, connectionType: string, openedBy: OpenSession["openedBy"]): OpenSession {
  return { sessionId, name, connectionType, vault: null, entryId: null, openedBy, takenOver: false };
}

const byPatch = { kind: "chat", chatId: PATCH, name: "Patch the web servers" } as const;
const WEB01 = open("s-web01", "web-01", "ssh", byPatch);
const DC = open("s-dc", "hd-dc01", "rdp", byPatch);
const NAS = open("s-nas", "nas-01", "ssh", { kind: "manual" });
const OUTSIDE = open("s-out", "build-mac", "vnc", { kind: "external_agent", name: "Claude Code" });
const GONE = open("s-gone", "printer", "ssh", { kind: "chat", chatId: "chat-deleted", name: "Old chat" });

const initialChat = useChatStore.getState();
const initialList = useChatListStore.getState();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string, args?: Record<string, unknown>) => {
    if (channel === "chat_list") return { status: "saved", damaged: 0, chats: [item(PATCH, "Patch the web servers"), item(BACKUPS, "Check the backups")] };
    if (channel === "chat_saved_read") return { chat: { chatId: args?.chatId, provider: "claude", events: [{ type: "user_message", text: "hi" }], skipped: 0, live: false } };
    return undefined;
  });
  Object.values(toast).forEach((fn) => fn.mockReset());
  useChatStore.setState(initialChat, true);
  useChatListStore.setState(initialList, true);
  useChatListUiStore.setState({ dialog: null, showScheduled: false, showArchived: false });
  useTerminalChatStore.setState({ chats: [], openId: null });
  useChatSessionTabsStore.setState({ shownByChat: {}, collapsed: new Set(), wide: true });
  useVaultStore.setState({ isUnlocked: true });
  useSessionStore.getState().clearAll();
  useLayoutStore.getState().resetLayout();
  useSessionStore.getState().addSession({ id: "s-web01", type: "ssh", title: "web-01", status: "connected", chatId: PATCH }, { activate: false });
  useSessionStore.getState().addSession({ id: "s-dc", type: "rdp", title: "hd-dc01", status: "disconnected", error: "gone", chatId: PATCH }, { activate: false });
  useSessionStore.getState().addSession({ id: "s-nas", type: "ssh", title: "nas-01", status: "connected" }, { activate: false });
  useOpenSessionsStore.setState({ sessions: [WEB01, DC, NAS, OUTSIDE, GONE] });
});

afterEach(() => {
  vi.useRealTimers();
  useOpenSessionsStore.setState({ sessions: [] });
});

async function shown() {
  render(<ChatList />);
  await waitFor(() => expect(document.querySelectorAll("[data-cv-chat-row]").length).toBe(2));
}

const nested = (chatId: string) => document.querySelector<HTMLElement>(`[data-cv-chat-sessions-of="${chatId}"]`);
const rowsIn = (el: Element | null) => [...(el?.querySelectorAll<HTMLElement>("[data-cv-open-session]") ?? [])].map((r) => r.dataset.cvOpenSession);

describe("open sessions in the Chats list", () => {
  it("nests a chat's sessions right under its row, with their state", async () => {
    await shown();
    const under = nested(PATCH)!;
    expect(under.previousElementSibling?.getAttribute("data-cv-chat-entry")).toBe(PATCH);
    expect(rowsIn(under)).toEqual(["s-web01", "s-dc"]);
    expect(within(under).getByText("2 open sessions")).toBeTruthy();
    expect(under.querySelector('[data-cv-open-session="s-dc"] [data-cv-state]')?.getAttribute("data-cv-state")).toBe("disconnected");
    expect(nested(BACKUPS)).toBeNull();
  });

  it("puts sessions of no listed chat at the top, in their own groups: the user's, external agents', a gone chat's", async () => {
    await shown();
    const top = document.querySelector<HTMLElement>("[data-cv-open-sessions]")!;
    const groups = [...top.querySelectorAll<HTMLElement>("[data-cv-open-sessions-group]")].map((g) => [g.getAttribute("aria-label"), rowsIn(g), g.querySelector("[data-cv-open-sessions-count]")?.textContent]);
    expect(groups).toEqual([
      ["Opened by you", ["s-nas"], "1"],
      ["External agents", ["s-out"], "1"],
      ["Other chats", ["s-gone"], "1"],
    ]);
    expect(within(screen.getByRole("region", { name: "External agents" })).getByText("Claude Code (self-declared)")).toBeTruthy();
    const firstGroup = document.querySelector("[data-cv-chat-group]")!;
    expect(top.compareDocumentPosition(firstGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("filters the sessions at the top by the search, and drops a group with no hit", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_list") return { status: "saved", damaged: 0, chats: [item(PATCH, "Patch the web servers"), item(BACKUPS, "Check the backups")] };
      if (channel === "chat_search") return { chatIds: [], snippets: {} };
      return undefined;
    });
    await shown();
    fireEvent.change(screen.getByRole("textbox", { name: "Search chats" }), { target: { value: "NAS" } });
    await waitFor(() => expect(document.querySelectorAll("[data-cv-chat-row]").length).toBe(0));
    const top = document.querySelector<HTMLElement>("[data-cv-open-sessions]")!;
    expect([...top.querySelectorAll<HTMLElement>("[data-cv-open-sessions-group]")].map((g) => [g.getAttribute("aria-label"), rowsIn(g)])).toEqual([["Opened by you", ["s-nas"]]]);
    expect(screen.queryByText(/match/)).toBeNull();

    fireEvent.change(screen.getByRole("textbox", { name: "Search chats" }), { target: { value: "nothing like it" } });
    expect(await screen.findByText("No chats or sessions match")).toBeInTheDocument();
    expect(document.querySelector("[data-cv-open-sessions]")).toBeNull();
  });

  it("shows only the groups that have sessions", async () => {
    useOpenSessionsStore.setState({ sessions: [WEB01, OUTSIDE] });
    await shown();
    expect(screen.queryByRole("region", { name: "Opened by you" })).toBeNull();
    expect(rowsIn(screen.getByRole("region", { name: "External agents" }))).toEqual(["s-out"]);
  });

  it("shows no Open sessions group while every session sits under its chat", async () => {
    useOpenSessionsStore.setState({ sessions: [WEB01] });
    await shown();
    expect(document.querySelector("[data-cv-open-sessions]")).toBeNull();
    expect(rowsIn(nested(PATCH))).toEqual(["s-web01"]);
  });

  it("folds a chat's sessions away and back with its caret", async () => {
    await shown();
    const toggle = document.querySelector<HTMLElement>(`[data-cv-chat-sessions-toggle="${PATCH}"]`)!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(rowsIn(nested(PATCH))).toEqual([]);
    fireEvent.click(toggle);
    expect(rowsIn(nested(PATCH))).toEqual(["s-web01", "s-dc"]);
  });

  it("opens the chat on that session's sub-tab when its row is clicked", async () => {
    await shown();
    fireEvent.click(document.querySelector<HTMLElement>('[data-cv-open-session="s-dc"]')!);
    await waitFor(() => expect(useChatStore.getState().chatId).toBe(PATCH));
    expect(useChatSessionTabsStore.getState().shownByChat[PATCH]).toBe("s-dc");
    expect(getAllLeaves(useLayoutStore.getState().root)[0].activeSessionId).toBe(CHAT_SESSION_ID);
    expect(document.querySelector('[data-cv-open-session="s-dc"]')?.closest("[data-selected]")).not.toBeNull();
  });

  it("ends a session from its close button", async () => {
    await shown();
    fireEvent.click(screen.getByRole("button", { name: "Close web-01" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("terminal_close", { sessionId: "s-web01" }));
    fireEvent.click(screen.getByRole("button", { name: "Close build-mac" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("open_session_close", { sessionId: "s-out" }));
  });

  it("says an outside agent keeps a session the window has no view of", async () => {
    await shown();
    fireEvent.click(document.querySelector<HTMLElement>('[data-cv-open-session="s-out"]')!);
    expect(toast.info).toHaveBeenCalledWith("build-mac has no tab", "Claude Code (self-declared) works in it without one. The agent keeps it.");
  });

  it("brings the tab of the user's own session forward", async () => {
    await shown();
    fireEvent.click(document.querySelector<HTMLElement>('[data-cv-open-session="s-nas"]')!);
    expect(getAllLeaves(useLayoutStore.getState().root)[0].activeSessionId).toBe("s-nas");
  });

  it("marks no session row while a narrow Chat tab shows the chat itself", async () => {
    useChatSessionTabsStore.setState({ wide: false });
    await shown();
    fireEvent.click(screen.getByText("Patch the web servers"));
    await waitFor(() => expect(useChatStore.getState().chatId).toBe(PATCH));
    expect(nested(PATCH)!.querySelector("[data-selected]")).toBeNull();
    fireEvent.click(document.querySelector<HTMLElement>('[data-cv-open-session="s-web01"]')!);
    expect(document.querySelector('[data-cv-open-session="s-web01"]')?.closest("[data-selected]")).not.toBeNull();
  });
});
