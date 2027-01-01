import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatListItem } from "../../../stores/chatListStore";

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
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast }));

import ChatList from "../ChatList";
import { useChatListStore } from "../../../stores/chatListStore";
import { useChatStore } from "../../../stores/chatStore";
import { useTerminalChatStore } from "../../../stores/terminalChatStore";
import { useSessionStore } from "../../../stores/sessionStore";
import { getAllLeaves, useLayoutStore } from "../../../stores/layoutStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { CHAT_SESSION_ID } from "../../../lib/dashboardSessions";

const DISKS = "0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10";
const CERT = "9d2f3e45-2222-4a3c-9e55-2f0c1f6a7d10";
const VAULT = { id: "v1", name: "Northwind IT" };

const RUN = {
  request_id: "q-run",
  kind: "normal",
  choices: ["once", "asset_in_chat", "deny"],
  vault: VAULT,
  agent_name: "Claude",
  chat: { id: DISKS, name: "Check the disks" },
  detail: { type: "tool_call", tool: "terminal_execute", tool_class: "act", target: "web-01", summary: "df -h" },
};
const REVEAL = {
  request_id: "q-reveal",
  kind: "always_ask",
  choices: ["once", "deny"],
  vault: VAULT,
  agent_name: "Claude",
  chat: { id: CERT, name: "Renew the certificate" },
  detail: { type: "reveal", secret_kind: "credential", target_id: "c9", target_name: "NAS admin", owner_name: null, purpose: "log in" },
};
const OUTSIDE = {
  request_id: "q-outside",
  kind: "normal",
  choices: ["once", "deny"],
  vault: VAULT,
  agent_name: "some program",
  self_declared: true,
  chat: null,
  detail: { type: "tool_call", tool: "local_shell_create", tool_class: "act", target: null, summary: null },
};

function item(chatId: string, title: string): ChatListItem {
  const at = Date.now() - 60_000;
  return { chatId, provider: "claude", title, createdAt: at, updatedAt: at, pinned: false, archived: false, live: false, running: false, paused: false };
}

let pending: unknown[];
const initialChat = useChatStore.getState();
const initialList = useChatListStore.getState();

function emit(channel: string, payload: unknown) {
  act(() => listeners.get(channel)?.forEach((h) => h({ payload })));
}
const ask = (q: unknown) => emit("mcp:approval_request", q);
const answered = (id: string) => emit("mcp:approval_resolved", { request_id: id, answer: { choice: "once" } });

const needsTab = () => screen.getByRole("tab", { name: /Needs you/ });
const waiting = () => [...document.querySelectorAll<HTMLElement>("[data-cv-needs-you-item]")];
const itemFor = (id: string) => document.querySelector<HTMLElement>(`[data-cv-needs-you-item="${id}"]`)!;

async function shown() {
  render(<ChatList />);
  await waitFor(() => expect(document.querySelectorAll("[data-cv-chat-row]").length).toBeGreaterThan(0));
}

beforeEach(() => {
  listeners.clear();
  pending = [];
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string, args?: Record<string, unknown>) => {
    if (channel === "chat_list") return { status: "saved", damaged: 0, chats: [item(DISKS, "Check the disks"), item(CERT, "Renew the certificate")] };
    if (channel === "approval_list_pending") return pending;
    if (channel === "chat_saved_read") return { chat: { chatId: args?.chatId, provider: "claude", events: [], skipped: 0, live: false } };
    return true;
  });
  Object.values(toast).forEach((fn) => fn.mockReset());
  useChatStore.setState(initialChat, true);
  useChatListStore.setState(initialList, true);
  useTerminalChatStore.setState({ chats: [], openId: null });
  useVaultStore.setState({ isUnlocked: true });
  useSessionStore.getState().clearAll();
  useLayoutStore.getState().resetLayout();
});

describe("the Needs you count", () => {
  it("matches the questions waiting across every chat and external agents", async () => {
    pending = [RUN];
    await shown();
    await waitFor(() => expect(needsTab()).toHaveTextContent("Needs you1"));
    expect(within(needsTab()).getByText("1")).toHaveClass("bg-waiting", "text-warning");
    ask(REVEAL);
    ask(OUTSIDE);
    expect(needsTab()).toHaveTextContent("Needs you3");
    answered(RUN.request_id);
    expect(needsTab()).toHaveTextContent("Needs you2");
  });
});

describe("the Needs you view", () => {
  it("lists each waiting question with who asks, what it is, and its vault", async () => {
    pending = [RUN, REVEAL, OUTSIDE];
    await shown();
    await waitFor(() => expect(needsTab()).toHaveTextContent("Needs you3"));
    fireEvent.click(needsTab());
    expect(waiting().map((w) => w.dataset.cvNeedsYouItem)).toEqual(["q-run", "q-reveal", "q-outside"]);
    const run = within(itemFor("q-run"));
    expect(run.getByText("Check the disks")).toBeInTheDocument();
    expect(run.getByRole("heading", { name: "Run a command on web-01?" })).toBeInTheDocument();
    expect(run.getByText("Northwind IT")).toBeInTheDocument();
    expect(within(itemFor("q-outside")).getByText("some program (self-declared)")).toBeInTheDocument();
  });

  it("keeps the asset's name whole in the question, so it is never split at its dash", async () => {
    pending = [RUN];
    await shown();
    await waitFor(() => expect(needsTab()).toHaveTextContent("Needs you1"));
    fireEvent.click(needsTab());
    const question = within(itemFor("q-run")).getByRole("heading", { name: "Run a command on web-01?" });
    expect(within(question).getByText("web-01?")).toHaveClass("inline-block");
  });

  it("leads each item with the question and keeps the chat's name as a small line under it", async () => {
    pending = [RUN];
    await shown();
    await waitFor(() => expect(needsTab()).toHaveTextContent("Needs you1"));
    fireEvent.click(needsTab());
    const item = itemFor("q-run");
    const question = within(item).getByRole("heading", { name: "Run a command on web-01?" });
    const chat = within(item).getByText("Check the disks");
    expect(within(question).getByText("web-01?").closest(".font-semibold")).not.toBeNull();
    expect(chat.className).not.toContain("font-semibold");
    expect(question.compareDocumentPosition(chat) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("answers a normal question with Allow once, and the answer anywhere takes it off the list", async () => {
    pending = [RUN];
    await shown();
    await waitFor(() => expect(needsTab()).toHaveTextContent("Needs you1"));
    fireEvent.click(needsTab());
    const run = within(itemFor("q-run"));
    expect(run.getAllByRole("button").map((b) => b.textContent)).toEqual(["Open", "Allow once", "Deny"]);
    await act(async () => fireEvent.click(run.getByRole("button", { name: "Allow once" })));
    expect(invoke).toHaveBeenCalledWith("approval_respond", { request_id: "q-run", choice: "once" });
    answered("q-run");
    expect(waiting()).toEqual([]);
    expect(screen.getByText("Nothing is waiting for you")).toBeInTheDocument();
  });

  it("answers a normal question with Deny, with no note", async () => {
    pending = [RUN];
    await shown();
    await waitFor(() => expect(needsTab()).toHaveTextContent("Needs you1"));
    fireEvent.click(needsTab());
    await act(async () => fireEvent.click(within(itemFor("q-run")).getByRole("button", { name: "Deny" })));
    expect(invoke).toHaveBeenCalledWith("approval_respond", { request_id: "q-run", choice: "deny", note: null });
  });

  it("says so when the question was already answered elsewhere", async () => {
    pending = [RUN];
    await shown();
    await waitFor(() => expect(needsTab()).toHaveTextContent("Needs you1"));
    fireEvent.click(needsTab());
    invoke.mockImplementationOnce(async () => {
      throw new Error("This question was already answered");
    });
    await act(async () => fireEvent.click(within(itemFor("q-run")).getByRole("button", { name: "Allow once" })));
    expect(within(itemFor("q-run")).getByText("This question was already answered")).toBeInTheDocument();
  });

  it("says a question about a new server is that, not that it always asks", async () => {
    pending = [{ ...REVEAL, detail: { type: "tool_call", tool: "connection_open_entry", tool_class: "always-ask", target: "web-01", summary: "Trust the host key of web-01:22?", reason: "new_server" } }];
    await shown();
    fireEvent.click(needsTab());
    const item = within(itemFor("q-reveal"));
    expect(item.getByText("New server")).toBeInTheDocument();
    expect(item.queryByText("Always asks")).not.toBeInTheDocument();
    expect(item.getAllByRole("button").map((b) => b.textContent)).toEqual(["Open to answer"]);
  });

  it("offers only Open to answer for an always-ask question, which opens its chat", async () => {
    pending = [REVEAL];
    await shown();
    await waitFor(() => expect(needsTab()).toHaveTextContent("Needs you1"));
    fireEvent.click(needsTab());
    const reveal = within(itemFor("q-reveal"));
    expect(reveal.getAllByRole("button").map((b) => b.textContent)).toEqual(["Open to answer"]);
    expect(reveal.getByText("Always asks")).toBeInTheDocument();
    await act(async () => fireEvent.click(reveal.getByRole("button", { name: "Open to answer" })));
    await waitFor(() => expect(useChatStore.getState().chatId).toBe(CERT));
    expect(getAllLeaves(useLayoutStore.getState().root)[0].activeSessionId).toBe(CHAT_SESSION_ID);
    expect(invoke).not.toHaveBeenCalledWith("approval_respond", expect.anything());
  });
});

describe("Working now", () => {
  it("holds a chat that needs the user, marked Needs you, and lets it go once answered", async () => {
    await shown();
    expect(document.querySelector("[data-cv-chat-group='working']")).toBeNull();
    ask(RUN);
    const row = document.querySelector<HTMLElement>(`[data-cv-chat-group='working'] [data-cv-chat-entry="${DISKS}"]`);
    expect(row?.dataset.cvChatActivity).toBe("needs_you");
    answered(RUN.request_id);
    expect(document.querySelector("[data-cv-chat-group='working']")).toBeNull();
  });
});

it("protects a question moving up into a resolved one's place but leaves a stationary question clickable", async () => {
  const now = vi.spyOn(performance, "now").mockReturnValue(5000);
  const places = vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const index = waiting().findIndex((item) => item.contains(this));
    return new DOMRect(50, 100 + index * 130, 100, 26);
  });
  try {
    pending = [RUN, { ...RUN, request_id: "middle" }, { ...RUN, request_id: "last" }];
    await shown();
    await waitFor(() => expect(needsTab()).toHaveTextContent("Needs you3"));
    fireEvent.click(needsTab());
    answered("middle");
    now.mockReturnValue(5400);
    const click = (id: string) => fireEvent.click(within(itemFor(id)).getByText("Deny"), { detail: 1 });
    click("last");
    expect(invoke).not.toHaveBeenCalledWith("approval_respond", expect.anything());
    await act(async () => void click("q-run"));
    expect(invoke).toHaveBeenCalledWith("approval_respond", { request_id: "q-run", choice: "deny", note: null });
  } finally {
    places.mockRestore();
    now.mockRestore();
  }
});
