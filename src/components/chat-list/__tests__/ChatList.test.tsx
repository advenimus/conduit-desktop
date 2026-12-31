import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setIconPack } from "@conduit/design-system/icons";
import type { ChatListItem } from "../../../stores/chatListStore";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast }));

import ChatList from "../ChatList";
import ChatListDialogs from "../ChatListDialogs";
import { useChatListUiStore } from "../../../stores/chatListUiStore";
import { useChatListStore } from "../../../stores/chatListStore";
import { useChatStore } from "../../../stores/chatStore";
import { useTerminalChatStore } from "../../../stores/terminalChatStore";
import { useSessionStore } from "../../../stores/sessionStore";
import { getAllLeaves, useLayoutStore } from "../../../stores/layoutStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useOpenSessionsStore, type OpenSession } from "../../../stores/openSessionsStore";
import { newTranscript } from "../../../lib/chatEvents";
import { CHAT_SESSION_ID } from "../../../lib/dashboardSessions";

const NOW = new Date(2026, 11, 3, 15, 0).getTime();
const HOUR = 60 * 60 * 1000;
const BACKUPS = "0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10";
const PRINTER = "7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10";
const CERT = "9d2f3e45-2222-4a3c-9e55-2f0c1f6a7d10";
const OLD = "a1b2c3d4-3333-4a3c-9e55-2f0c1f6a7d10";

function item(chatId: string, title: string, updatedAt: number, more: Partial<ChatListItem> = {}): ChatListItem {
  return { chatId, provider: "claude", title, createdAt: updatedAt, updatedAt, pinned: false, archived: false, live: false, running: false, paused: false, ...more };
}

let saved: ChatListItem[];
const initialChat = useChatStore.getState();
const initialList = useChatListStore.getState();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  saved = [
    item(BACKUPS, "Check the nightly backups", NOW - HOUR),
    item(PRINTER, "Move the printer share", NOW - 26 * HOUR, { provider: "codex" }),
    item(CERT, "Renew the clinic certificate", NOW - 40 * 24 * HOUR, { pinned: true }),
    item(OLD, "Old firewall audit", NOW - 50 * 24 * HOUR, { archived: true }),
  ];
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string, args?: Record<string, unknown>) => {
    if (channel === "chat_list") return { status: "saved", damaged: 0, chats: saved };
    if (channel === "chat_search") return { chatIds: String(args?.query).includes("printer") ? [PRINTER] : [] };
    if (channel === "chat_saved_read") return { chat: { chatId: args?.chatId, provider: "claude", events: [{ type: "user_message", text: "Check the nightly backups" }], skipped: 0, live: false } };
    return undefined;
  });
  Object.values(toast).forEach((fn) => fn.mockReset());
  useChatStore.setState(initialChat, true);
  useChatListStore.setState(initialList, true);
  useChatListUiStore.setState({ dialog: null, showScheduled: false, showArchived: false });
  useTerminalChatStore.setState({ chats: [], openId: null, workingSessions: new Set() });
  useVaultStore.setState({ isUnlocked: true });
  useSessionStore.getState().clearAll();
  useLayoutStore.getState().resetLayout();
});

afterEach(() => vi.useRealTimers());

// Icons are told apart here by the classes Lucide puts on them.
beforeAll(() => setIconPack("lucide"));

const groups = () =>
  [...document.querySelectorAll<HTMLElement>("[data-cv-chat-group]")].map((g) => [
    g.dataset.cvChatGroup,
    [...g.querySelectorAll<HTMLElement>("[data-cv-chat-row]")].map((r) => r.querySelector("[data-cv-chat-title]")!.textContent),
  ]);
const row = (title: string) => screen.getByText(title).closest<HTMLElement>("[data-cv-chat-entry]")!;

async function shown() {
  render(<><ChatList /><ChatListDialogs /></>);
  await waitFor(() => expect(document.querySelectorAll("[data-cv-chat-row]").length).toBeGreaterThan(0));
}

describe("the chat list", () => {
  it("draws its rows as rows on the canvas, where the pointer's fill stays apart from the chosen row's", async () => {
    await shown();
    expect(row("Check the nightly backups").closest(".on-canvas")).not.toBeNull();
    expect(document.querySelector("[data-cv-scheduled-toggle]")!.closest(".on-canvas")).not.toBeNull();
    expect(document.querySelector("[data-cv-chat-archived-toggle]")!.closest(".on-canvas")).not.toBeNull();
  });

  it("groups the account's chats: Pinned, Today, Yesterday, Earlier, with archived chats put away", async () => {
    await shown();
    expect(groups()).toEqual([
      ["pinned", ["Renew the clinic certificate"]],
      ["today", ["Check the nightly backups"]],
      ["yesterday", ["Move the printer share"]],
    ]);
    expect(screen.queryByText("Old firewall audit")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Archived/ }));
    expect(groups().slice(-1)[0]).toEqual(["archived", ["Old firewall audit"]]);
  });

  it("puts running chats and working terminal chats in Working now at the top, the terminal chat marked by a terminal icon", async () => {
    saved[1] = { ...saved[1], live: true, running: true };
    useTerminalChatStore.getState().start("codex");
    const { chats, attach, setWorking } = useTerminalChatStore.getState();
    attach(chats[0].id, "pty-1");
    setWorking([{ sessionId: "pty-1", working: true, live: true }]);
    await shown();
    expect(groups()[0]).toEqual(["working", ["Codex in a terminal", "Move the printer share"]]);
    expect(row("Codex in a terminal").querySelector("[data-cv-chat-kind='terminal']")).not.toBeNull();
    expect(row("Move the printer share").dataset.cvChatActivity).toBe("running");
  });

  it("puts a chat Conduit closed under in Working now as Paused, after the running ones", async () => {
    saved[0] = { ...saved[0], paused: true };
    saved[1] = { ...saved[1], live: true, running: true };
    await shown();
    expect(groups()[0]).toEqual(["working", ["Move the printer share", "Check the nightly backups"]]);
    expect(row("Check the nightly backups").dataset.cvChatActivity).toBe("paused");
    expect(within(row("Check the nightly backups")).getByText("Paused")).toBeInTheDocument();
    expect(within(row("Check the nightly backups")).getByText("Paused").querySelector("svg.lucide-circle-pause")).not.toBeNull();
  });

  it("shows a chat as running the moment this window sends it a message", async () => {
    await shown();
    act(() => useChatStore.setState({ chatId: BACKUPS, transcript: { ...newTranscript("claude"), running: true } }));
    expect(groups()[0]).toEqual(["working", ["Check the nightly backups"]]);
  });

  it("opens a chat in the Chat tab", async () => {
    await shown();
    await act(async () => fireEvent.click(screen.getByText("Check the nightly backups")));
    await waitFor(() => expect(useChatStore.getState().chatId).toBe(BACKUPS));
    expect(invoke).toHaveBeenCalledWith("chat_saved_read", { chatId: BACKUPS });
    expect(getAllLeaves(useLayoutStore.getState().root)[0].activeSessionId).toBe(CHAT_SESSION_ID);
    expect(row("Check the nightly backups").dataset.cvChatOpen).toBe("");
  });

  it("keeps New chat and the search box a full 12px in from both sides of the pane", async () => {
    await shown();
    const head = screen.getByRole("textbox", { name: "Search chats" }).closest<HTMLElement>("[data-cv-chat-list-head]")!;
    expect(head).toContainElement(screen.getByRole("button", { name: "New chat" }));
    expect(head).toHaveClass("px-3");
    expect(head).not.toHaveClass("px-2");
  });

  it("New chat empties the Chat tab and shows it", async () => {
    useChatStore.setState({ chatId: BACKUPS });
    await shown();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "New chat" })));
    expect(useChatStore.getState().chatId).toBeNull();
    expect(getAllLeaves(useLayoutStore.getState().root)[0].activeSessionId).toBe(CHAT_SESSION_ID);
  });

  it("pins and archives a chat from its row", async () => {
    await shown();
    await act(async () => fireEvent.click(within(row("Check the nightly backups")).getByRole("button", { name: "Pin" })));
    expect(invoke).toHaveBeenCalledWith("chat_mark", { chatId: BACKUPS, pinned: true });
    await act(async () => fireEvent.click(within(row("Renew the clinic certificate")).getByRole("button", { name: "Unpin" })));
    expect(invoke).toHaveBeenCalledWith("chat_mark", { chatId: CERT, pinned: false });
    await act(async () => fireEvent.click(within(row("Move the printer share")).getByRole("button", { name: "Archive" })));
    expect(invoke).toHaveBeenCalledWith("chat_mark", { chatId: PRINTER, archived: true });
    expect(toast.success).toHaveBeenCalledWith("Chat archived", expect.objectContaining({ actions: [expect.objectContaining({ label: "Undo" })] }));
    expect(invoke.mock.calls.filter(([c]) => c === "chat_list").length).toBeGreaterThan(3);
  });

  it("renames a chat", async () => {
    await shown();
    fireEvent.click(within(row("Move the printer share")).getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const box = screen.getByRole("textbox", { name: "Chat name" }) as HTMLInputElement;
    expect(box.value).toBe("Move the printer share");
    fireEvent.change(box, { target: { value: "Harbor printer move" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Rename" })));
    expect(invoke).toHaveBeenCalledWith("chat_mark", { chatId: PRINTER, name: "Harbor printer move" });
  });

  it("lists everything it can do in More, as the hover buttons do", async () => {
    await shown();
    fireEvent.click(within(row("Move the printer share")).getByRole("button", { name: "More" }));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Pin", "Archive", "Rename", "Delete"]);
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Pin" })));
    expect(invoke).toHaveBeenCalledWith("chat_mark", { chatId: PRINTER, pinned: true });
    fireEvent.click(within(row("Renew the clinic certificate")).getByRole("button", { name: "More" }));
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Unpin", "Archive", "Rename", "Delete"]);
  });

  it("deletes a chat after a confirm that says the provider's own history is kept", async () => {
    useChatStore.setState({ chatId: PRINTER });
    await shown();
    fireEvent.click(within(row("Move the printer share")).getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Codex keeps its own copy of the conversation");
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Delete" })));
    expect(invoke).toHaveBeenCalledWith("chat_delete", { chatId: PRINTER });
    expect(useChatStore.getState().chatId).toBeNull();
    expect(toast.success).toHaveBeenCalledWith("Chat deleted");
  });

  it("shows a terminal chat whose program waits at its prompt as idle, not working, and running again once it works", async () => {
    useTerminalChatStore.getState().start("claude");
    const id = useTerminalChatStore.getState().chats[0].id;
    await shown();
    expect(groups().find(([g]) => g === "working")).toBeUndefined();
    expect(row("Claude Code in a terminal").dataset.cvChatActivity).toBe("idle");
    expect(within(row("Claude Code in a terminal")).queryByLabelText("Running")).toBeNull();
    act(() => {
      useTerminalChatStore.getState().setWorking([{ sessionId: "pty-1", working: true, live: true }]);
      useTerminalChatStore.getState().attach(id, "pty-1");
    });
    expect(row("Claude Code in a terminal").dataset.cvChatActivity).toBe("running");
    act(() => useTerminalChatStore.getState().setWorking([{ sessionId: "pty-1", working: false, live: false }]));
    expect(row("Claude Code in a terminal").dataset.cvChatActivity).toBe("idle");
  });

  it("keeps a working terminal chat that prints nothing in Working now, with its time instead of a spinner", async () => {
    useTerminalChatStore.getState().start("claude");
    const id = useTerminalChatStore.getState().chats[0].id;
    await shown();
    act(() => {
      useTerminalChatStore.getState().setWorking([{ sessionId: "pty-1", working: true, live: true }]);
      useTerminalChatStore.getState().attach(id, "pty-1");
    });
    expect(within(row("Claude Code in a terminal")).getByLabelText("Running")).toBeInTheDocument();
    act(() => useTerminalChatStore.getState().setWorking([{ sessionId: "pty-1", working: true, live: false }]));
    expect(groups()[0]).toEqual(["working", ["Claude Code in a terminal"]]);
    expect(within(row("Claude Code in a terminal")).queryByLabelText("Running")).toBeNull();
    expect(row("Claude Code in a terminal").textContent).toMatch(/\d:\d\d/);
  });

  it("ends a terminal chat from its row; a terminal chat cannot be pinned or archived", async () => {
    useTerminalChatStore.getState().start("claude");
    await shown();
    const terminal = row("Claude Code in a terminal");
    expect(within(terminal).queryByRole("button", { name: "Pin" })).toBeNull();
    fireEvent.click(within(terminal).getByRole("button", { name: "End terminal chat" }));
    expect(useTerminalChatStore.getState().chats).toEqual([]);
  });

  it("searches titles and words in every chat, archived ones too", async () => {
    useTerminalChatStore.getState().start("claude");
    await shown();
    fireEvent.change(screen.getByRole("textbox", { name: "Search chats" }), { target: { value: "printer" } });
    await waitFor(() => expect(groups()).toEqual([["yesterday", ["Move the printer share"]]]));
    expect(invoke).toHaveBeenCalledWith("chat_search", { query: "printer" });
    fireEvent.change(screen.getByRole("textbox", { name: "Search chats" }), { target: { value: "terminal" } });
    await waitFor(() => expect(groups()).toEqual([["today", ["Claude Code in a terminal"]]]));
    fireEvent.change(screen.getByRole("textbox", { name: "Search chats" }), { target: { value: "nothing like it" } });
    expect(await screen.findByText("No chats or sessions match")).toBeInTheDocument();
  });

  it("shows where a word matched, in bold, when the title does not hold it", async () => {
    invoke.mockImplementation(async (channel: string, args?: Record<string, unknown>) => {
      if (channel === "chat_list") return { status: "saved", damaged: 0, chats: saved };
      if (channel === "chat_search") return { chatIds: [PRINTER, BACKUPS], snippets: { [PRINTER]: "…the toner is low and the Printer needs paper" } };
      return args === undefined ? undefined : undefined;
    });
    await shown();
    fireEvent.change(screen.getByRole("textbox", { name: "Search chats" }), { target: { value: "printer" } });
    await waitFor(() => expect(document.querySelector("[data-cv-chat-row] strong")).not.toBeNull());
    const printer = row("Move the printer share");
    expect(printer.textContent).toContain("the toner is low and the Printer needs paper");
    expect([...printer.querySelectorAll("strong")].map((b) => b.textContent)).toEqual(["Printer"]);
    expect(row("Check the nightly backups").querySelector("strong")).toBeNull();
  });

  it("looks again when a chat takes a message or ends a reply", async () => {
    await shown();
    const lists = () => invoke.mock.calls.filter(([c]) => c === "chat_list").length;
    const before = lists();
    saved.push(item(PRINTER.replace("7c", "8c"), "A brand new chat", NOW));
    act(() => useChatStore.getState().receive({ chatId: "chat-9", event: { type: "user_message", text: "A brand new chat" } }));
    await waitFor(() => expect(lists()).toBe(before + 1));
    expect(await screen.findByText("A brand new chat")).toBeInTheDocument();
  });

  it("says there are no chats yet", async () => {
    saved = [];
    render(<><ChatList /><ChatListDialogs /></>);
    expect(await screen.findByText("No chats yet")).toBeInTheDocument();
  });
});

describe("putting away a chat that has open sessions", () => {
  const SHELL: OpenSession = {
    sessionId: "s-1", name: "web-01", connectionType: "ssh", vault: null, entryId: null,
    openedBy: { kind: "chat", chatId: PRINTER, name: "Move the printer share" }, takenOver: false,
  };

  beforeEach(() => useOpenSessionsStore.setState({ sessions: [SHELL] }));
  afterEach(() => useOpenSessionsStore.setState({ sessions: [] }));

  it("asks before archiving, and closes the chat's sessions by default", async () => {
    await shown();
    fireEvent.click(within(row("Move the printer share")).getByRole("button", { name: "Archive" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("1 open session");
    expect(within(dialog).getByRole("checkbox", { name: /Close it now/ })).toBeChecked();
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Archive" })));
    expect(invoke).toHaveBeenCalledWith("chat_mark", { chatId: PRINTER, archived: true, closeSessions: true });
  });

  it("keeps the sessions open as manual sessions when the user unticks the box", async () => {
    await shown();
    fireEvent.click(within(row("Move the printer share")).getByRole("button", { name: "Archive" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Close it now/ }));
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Archive" })));
    expect(invoke).toHaveBeenCalledWith("chat_mark", { chatId: PRINTER, archived: true, closeSessions: false });
  });

  it("offers to close them when deleting", async () => {
    await shown();
    fireEvent.click(within(row("Move the printer share")).getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /Close it now/ }));
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Delete" })));
    expect(invoke).toHaveBeenCalledWith("chat_delete", { chatId: PRINTER, closeSessions: false });
  });

  it("archives at once a chat with no open sessions", async () => {
    await shown();
    await act(async () => fireEvent.click(within(row("Check the nightly backups")).getByRole("button", { name: "Archive" })));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(invoke).toHaveBeenCalledWith("chat_mark", { chatId: BACKUPS, archived: true });
  });
});
