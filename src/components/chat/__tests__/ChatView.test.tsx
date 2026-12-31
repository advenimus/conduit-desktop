import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent, LiveChatEvent } from "../../../lib/chatEvents";

const invoke = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
vi.mock("../../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn((channel: string, handler: (e: { payload: unknown }) => void) => {
    listeners.set(channel, handler);
    return () => listeners.delete(channel);
  }),
}));

import { allInTranscript, inTranscript } from "./inTranscript";
import ChatView from "../ChatView";
import { startChatAbout, useChatStore } from "../../../stores/chatStore";
import { useAuthStore } from "../../../stores/authStore";
import { useChatListStore } from "../../../stores/chatListStore";
import type { AuthUser } from "../../../types/auth";

const initial = useChatStore.getState();
const NOTHING_SAVED = { status: "saved", damaged: 0, chat: null };

function emit(chatId: string, event: LiveChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId, event } }));
}

function box(): HTMLTextAreaElement {
  return screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
}

function typeAndSend(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_saved_latest") return NOTHING_SAVED;
    return channel === "chat_start" ? { chatId: "chat-1" } : undefined;
  });
  useChatStore.setState(initial, true);
});

describe("the chat in the Chat tab", () => {
  it("starts a Claude chat with the first message and streams the reply into the pane", async () => {
    render(<ChatView />);
    expect(screen.getByText("Chat with Claude")).toBeInTheDocument();

    typeAndSend("Which hosts are down?");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "Which hosts are down?" }));
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude" });
    expect(box().value).toBe("");

    emit("chat-1", { type: "user_message", text: "Which hosts are down?" });
    emit("chat-1", { type: "text_delta", text: "None " });
    expect(await inTranscript("Which hosts are down?")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
    emit("chat-1", { type: "text_delta", text: "are down." });
    emit("chat-1", { type: "turn_ended", outcome: "done" });
    expect(screen.getByText("None are down.")).toBeInTheDocument();
    fireEvent.change(box(), { target: { value: "Thanks" } });
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("shows the message while Claude Code starts, once", async () => {
    let sent!: () => void;
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_saved_latest") return NOTHING_SAVED;
      if (channel === "chat_start") return { chatId: "chat-1" };
      if (channel === "chat_send") await new Promise<void>((resolve) => (sent = resolve));
      return undefined;
    });
    render(<ChatView />);
    typeAndSend("Which hosts are down?");
    expect(await screen.findByText("Which hosts are down?")).toBeInTheDocument();
    expect(screen.getByText("Claude is working")).toBeInTheDocument();
    expect(document.querySelector("[data-cv-chat-status]")?.getAttribute("data-cv-chat-status")).toBe("running");
    emit("chat-1", { type: "user_message", text: "Which hosts are down?" });
    expect(allInTranscript("Which hosts are down?")).toHaveLength(1);
    await act(async () => sent());
    expect(allInTranscript("Which hosts are down?")).toHaveLength(1);
  });

  it("starts a Codex chat when Codex is chosen, shown the same way", async () => {
    render(<ChatView />);
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    expect(screen.getByText("Chat with Codex")).toBeInTheDocument();
    typeAndSend("hello");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "hello" }));
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "codex" });
    emit("chat-1", { type: "user_message", text: "hello" });
    emit("chat-1", { type: "text_delta", text: "Hi from Codex." });
    expect(await screen.findByText("Hi from Codex.")).toBeInTheDocument();
    expect(document.querySelector("[data-cv-chat-provider]")?.textContent).toContain("Codex");
    expect(screen.queryByRole("radio", { name: "Claude" })).not.toBeInTheDocument();
  });

  it("keeps the next message in the same chat", async () => {
    render(<ChatView />);
    typeAndSend("one");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "one" }));
    emit("chat-1", { type: "user_message", text: "one" });
    emit("chat-1", { type: "turn_ended", outcome: "done" });
    typeAndSend("two");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "two" }));
    expect(invoke.mock.calls.filter(([c]) => c === "chat_start")).toHaveLength(1);
  });

  it("shows why a chat could not start and gives the text back", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_saved_latest") return NOTHING_SAVED;
      if (channel === "chat_start") return { chatId: "chat-1" };
      if (channel === "chat_send") throw new Error("Claude Code is not installed on this computer.");
      return undefined;
    });
    render(<ChatView />);
    typeAndSend("hello");
    expect(await screen.findByText("Claude Code is not installed on this computer.")).toBeInTheDocument();
    expect(box().value).toBe("hello");
  });

  it("is still a new chat, not Ready, when its first message could not start it", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_saved_latest") return NOTHING_SAVED;
      if (channel === "chat_start") return { chatId: "chat-1" };
      if (channel === "chat_send") throw new Error("Conduit needs Claude Code 2.1.332 or newer, and this computer has 2.1.300.");
      return undefined;
    });
    render(<ChatView />);
    typeAndSend("hello");
    expect(await screen.findByText(/Conduit needs Claude Code 2\.1\.332 or newer/)).toBeInTheDocument();
    expect(status()).toBeUndefined();
    expect(screen.getByRole("heading", { name: "New chat" })).toBeInTheDocument();
    expect(invoke).toHaveBeenCalledWith("chat_close", { chatId: "chat-1" });
  });

  it("names an open chat as the chat list does, and keeps Chat until the list has a name", async () => {
    render(<ChatView />);
    typeAndSend("hello");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_start", expect.anything()));
    expect(await screen.findByRole("heading", { name: "Chat" })).toBeInTheDocument();
    act(() => useChatListStore.setState({ items: [{ chatId: "chat-1", provider: "claude", title: "Patch the web servers", createdAt: 1, updatedAt: 1, pinned: false, archived: false, live: true, running: false, paused: false }] }));
    expect(screen.getByRole("heading", { name: "Patch the web servers" })).toBeInTheDocument();
    act(() => useChatListStore.setState({ items: [] }));
  });

  it("keeps the header to the chat's name and state; the model, mode and reach sit in the message box", () => {
    useChatStore.setState((st) => ({ transcript: { ...st.transcript, approvalMode: "ask" } }));
    render(<ChatView />);
    const header = document.querySelector("[data-cv-chat-header]") as HTMLElement;
    expect(header.querySelector("select, [data-cv-chat-model], [data-cv-chat-mode], [data-cv-chat-reach]")).toBeNull();
    const controls = document.querySelector("[data-cv-chat-controls]") as HTMLElement;
    expect([...controls.querySelectorAll("[data-cv-chat-model], [data-cv-chat-mode], [data-cv-chat-reach]")].map((el) => el.getAttributeNames().find((n) => n.startsWith("data-cv-chat-")))).toEqual([
      "data-cv-chat-model",
      "data-cv-chat-mode",
      "data-cv-chat-reach",
    ]);
  });

  it("lets the message box's controls wrap onto a second line instead of pushing Send out", () => {
    render(<ChatView />);
    const controls = document.querySelector("[data-cv-chat-controls]") as HTMLElement;
    expect(controls.querySelector(".flex-wrap")).not.toBeNull();
    expect(within(controls).getAllByRole("button").pop()).toHaveAccessibleName("Send");
  });

  it("keeps Send on the last line of controls: it is no item of the wrapping row, and the last control leaves its room free", () => {
    render(<ChatView />);
    const row = document.querySelector("[data-cv-chat-controls] .flex-wrap")!;
    const send = screen.getByRole("button", { name: "Send" }).parentElement!;
    expect(send).toBe(row.lastElementChild);
    expect(send).toHaveClass("absolute", "right-0", "bottom-0");
    expect(row).toHaveClass("relative", "*:nth-last-2:mr-9");
    expect(send.previousElementSibling).toHaveAccessibleName("Don't use memory");
  });

  it("ignores events of another chat", async () => {
    render(<ChatView />);
    typeAndSend("mine");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
    emit("chat-9", { type: "user_message", text: "not mine" });
    expect(screen.queryByText("not mine")).not.toBeInTheDocument();
  });

  it("New chat empties the pane and leaves the open chat running", async () => {
    render(<ChatView />);
    typeAndSend("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
    emit("chat-1", { type: "user_message", text: "hi" });
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(screen.queryByText("hi")).not.toBeInTheDocument());
    expect(screen.getByText("Chat with Claude")).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalledWith("chat_close", expect.anything());
    expect(useChatStore.getState().parked["chat-1"]?.transcript.running).toBe(true);
  });
});

const SAVED_ID = "0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10";
const savedEvents: ChatEvent[] = [
  { type: "user_message", text: "Remember APPLE" },
  { type: "text_delta", text: "Noted." },
  { type: "turn_ended", outcome: "done" },
  { type: "user_message", text: "And BANANA" },
  { type: "text_delta", text: "Working on" },
];

/** The app with this chat saved. It says a chat it continues is open before it answers. */
function savedLatest(latest: unknown) {
  invoke.mockImplementation(async (channel: string, args?: { chatId: string }) => {
    if (channel === "chat_saved_latest") return latest;
    if (channel === "chat_continue") emit(args!.chatId, { type: "continued" });
    if (channel === "chat_start") return { chatId: "chat-1" };
    return undefined;
  });
}

const status = () => document.querySelector("[data-cv-chat-status]")?.getAttribute("data-cv-chat-status");

describe("saved chats in the Chat tab", () => {
  it("shows the newest saved chat after a restart, ended, with a turn cut short shown as stopped", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "codex", events: savedEvents, skipped: 0, live: false } });
    render(<ChatView />);
    expect(await inTranscript("Remember APPLE")).toBeInTheDocument();
    expect(screen.getByText("Noted.")).toBeInTheDocument();
    expect(screen.getByText("Working on")).toBeInTheDocument();
    expect(status()).toBe("ended");
    expect(document.querySelector("[data-cv-chat-provider]")?.textContent).toContain("Codex");
    expect(box()).toBeDisabled();
    expect(invoke).toHaveBeenCalledWith("chat_saved_latest");
  });

  it("shows the card of a session a saved chat opened as closed after a restart", async () => {
    const opened: ChatEvent[] = [
      { type: "user_message", text: "Open nas-01" },
      { type: "tool_call", id: "toolu_1", name: "mcp__conduit__connection_open_entry", input: { entry_id: "e-1" } },
      { type: "tool_result", id: "toolu_1", output: JSON.stringify({ id: "8f3e2a10-0000-4000-8000-000000000001" }), isError: false },
      { type: "turn_ended", outcome: "done" },
    ];
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: opened, skipped: 0, live: false } });
    render(<ChatView />);
    expect(await screen.findByText("This session is closed.")).toBeInTheDocument();
    expect(document.querySelector("[data-cv-session-card]")?.getAttribute("data-cv-session-card")).toBe("closed");
    expect(screen.queryByRole("button", { name: "Take over" })).not.toBeInTheDocument();
  });

  it("goes on with a saved chat that is still running in the app", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: savedEvents.slice(0, 3), skipped: 0, live: true } });
    render(<ChatView />);
    expect(await screen.findByText("Noted.")).toBeInTheDocument();
    expect(status()).toBe("ready");
    typeAndSend("next");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: SAVED_ID, text: "next" }));
    expect(invoke).not.toHaveBeenCalledWith("chat_start", expect.anything());
    emit(SAVED_ID, { type: "user_message", text: "next" });
    expect(screen.getByText("next")).toBeInTheDocument();
  });

  it("says when part of a saved chat could not be read", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: savedEvents.slice(0, 3), skipped: 2, live: false } });
    render(<ChatView />);
    expect(await screen.findByText("Part of this chat could not be read.")).toBeInTheDocument();
  });

  it("says when saved chats are damaged", async () => {
    savedLatest({ status: "saved", damaged: 2, chat: null });
    render(<ChatView />);
    expect(await screen.findByText(/2 saved chats are damaged/)).toBeInTheDocument();
  });

  it("leaves the pane as it is when the saved chat answer is not one", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    savedLatest(undefined);
    render(<ChatView />);
    await waitFor(() => expect(warn).toHaveBeenCalledWith("[chat] could not load the saved chat", expect.any(Error)));
    expect(screen.getByText("Chat with Claude")).toBeInTheDocument();
    expect(useChatStore.getState().saving).toBeNull();
    warn.mockRestore();
  });

  it("stays on the empty chat when nothing is saved", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: null });
    render(<ChatView />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_saved_latest"));
    expect(screen.getByText("Chat with Claude")).toBeInTheDocument();
    expect(document.querySelector("[data-cv-chat-saving]")).toBeNull();
  });

  it("keeps a new chat about an asset when the Chat tab opens, leaving the saved chat saved", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: savedEvents.slice(0, 3), skipped: 0, live: false } });
    await act(() => startChatAbout({ asset: { id: "e-1", name: "nas-01", type: "ssh" }, vault: { id: "v-1", name: "Personal" } }));
    render(<ChatView />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_saved_latest"));
    await act(async () => {});
    expect(document.querySelector("[data-cv-chat-context]")?.textContent).toContain("About nas-01 in Personal");
    expect(screen.queryByText("Noted.")).not.toBeInTheDocument();
    typeAndSend("check it");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_start", expect.objectContaining({ context: expect.objectContaining({ kind: "asset" }) })));
  });

  it("does not replace a chat the user started while the saved one was loading", async () => {
    let answer!: (v: unknown) => void;
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_saved_latest") return new Promise((resolve) => (answer = resolve));
      if (channel === "chat_start") return { chatId: "chat-1" };
      return undefined;
    });
    render(<ChatView />);
    typeAndSend("fresh");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "fresh" }));
    emit("chat-1", { type: "user_message", text: "fresh" });
    await act(async () => answer({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: savedEvents, skipped: 0, live: false } }));
    expect(await inTranscript("fresh")).toBeInTheDocument();
    expect(screen.queryByText("Remember APPLE")).not.toBeInTheDocument();
  });

  it("shows the chats of the account that signs in, not those of the one before", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: savedEvents.slice(0, 3), skipped: 0, live: true } });
    render(<ChatView />);
    expect(await screen.findByText("Noted.")).toBeInTheDocument();
    savedLatest({ status: "saved", damaged: 0, chat: null });
    act(() => useAuthStore.setState({ user: { id: "user-2" } as AuthUser }));
    await waitFor(() => expect(screen.queryByText("Noted.")).not.toBeInTheDocument());
    expect(screen.getByText("Chat with Claude")).toBeInTheDocument();
    act(() => useAuthStore.setState({ user: null }));
  });

  it("tells the user when chats cannot be saved on this computer", async () => {
    savedLatest({ status: "not_saved", damaged: 0, chat: null });
    render(<ChatView />);
    expect(await screen.findByText(/Chats can't be saved because .* Chats saved earlier are not lost/)).toBeInTheDocument();
  });

  it("offers Continue on a saved Codex chat, which then takes messages again", async () => {
    const events: ChatEvent[] = [{ type: "conversation", id: "thread-1", model: null }, ...savedEvents.slice(0, 3)];
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "codex", events, skipped: 0, live: false } });
    render(<ChatView />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    await waitFor(() => expect(status()).toBe("ready"));
    expect(invoke).toHaveBeenCalledWith("chat_continue", { chatId: SAVED_ID });
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
    typeAndSend("and the logs");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: SAVED_ID, text: "and the logs" }));
  });

  it("says why a saved chat could not continue, and leaves it ended", async () => {
    const events: ChatEvent[] = [{ type: "conversation", id: "thread-1", model: null }, ...savedEvents.slice(0, 3)];
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "codex", events, skipped: 0, live: false } };
      if (channel === "chat_continue") throw new Error("Codex could not open this chat's conversation again.");
      return undefined;
    });
    render(<ChatView />);
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Codex could not open this chat's conversation again.")).toBeInTheDocument();
    expect(status()).toBe("ended");
    expect(box()).toBeDisabled();
  });

  it("offers Continue when Codex stopped under a chat that runs here", async () => {
    savedLatest(NOTHING_SAVED);
    render(<ChatView />);
    typeAndSend("hello");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "hello" }));
    emit("chat-1", { type: "conversation", id: "thread-1", model: null });
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
    emit("chat-1", { type: "ended", message: "Codex stopped." });
    const button = await screen.findByRole("button", { name: "Continue" });
    // On the error's own line, not in a bar over the message box.
    expect(button.closest('[data-cv-chat-note="error"]')).toHaveTextContent("Codex stopped.");
    expect(screen.getAllByRole("button", { name: "Continue" })).toHaveLength(1);
  });

  it("offers no Continue on a saved chat with no conversation to continue", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: savedEvents, skipped: 0, live: false } });
    render(<ChatView />);
    expect(await inTranscript("Remember APPLE")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
  });

  it("offers to start over when saved chats cannot be read", async () => {
    savedLatest({ status: "unreadable", damaged: 0, chat: null });
    render(<ChatView />);
    fireEvent.click(await screen.findByRole("button", { name: "Delete saved chats and start over" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_saved_start_over"));
  });
});

describe("a chat Conduit closed while it was working", () => {
  const working: ChatEvent[] = [
    { type: "conversation", id: "session-1", model: null },
    { type: "user_message", text: "Set up the router VPN" },
    { type: "tool_call", id: "t1", name: "mcp__conduit__connection_open", input: { entry_id: "router" } },
    { type: "question", id: "t1", tool: "connection_open", input: { entry_id: "router" }, kind: "normal", vault: { id: "v-1", name: "Personal" }, detail: { type: "tool_call", tool: "connection_open", tool_class: "look", target: "Router admin", summary: null } },
    { type: "question_answered", id: "t1", choice: "once", note: null },
    { type: "tool_result", id: "t1", output: JSON.stringify({ id: "8f3e2a10-0000-4000-8000-000000000001" }), isError: false },
    { type: "text_delta", text: "Filling in the settings." },
    { type: "tool_call", id: "t2", name: "mcp__conduit__web_click", input: { selector: "#save" } },
    { type: "question", id: "t2", tool: "web_click", input: { selector: "#save" }, kind: "normal", vault: { id: "v-1", name: "Personal" }, detail: { type: "tool_call", tool: "web_click", tool_class: "act", target: "Router admin", summary: "Click Save" } },
  ];
  const banner = () => document.querySelector<HTMLElement>("[data-cv-chat-paused]");
  const toolRows = () =>
    [...document.querySelectorAll("[data-cv-chat-tool]")].map((row) => [
      row.getAttribute("data-cv-chat-tool"),
      [...row.querySelectorAll("summary > span")].map((s) => s.textContent).filter(Boolean).join(" "),
    ]);

  it("shows it paused: what closed, the approval that will be asked again, and Continue; nothing carries on by itself", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: working, skipped: 0, live: false } });
    render(<ChatView />);
    await waitFor(() => expect(banner()).not.toBeNull());
    expect(status()).toBe("paused");
    const text = banner()!.innerText ?? banner()!.textContent;
    expect(text).toContain("Paused because Conduit closed");
    expect(text).toContain("The session to Router admin closed. The agent will be told and can open a new one.");
    expect(text).toContain("One approval was waiting: Click Save on Router admin. It will be asked again.");
    expect(text).toContain("Nothing restarts by itself.");
    expect(box()).not.toBeDisabled();
    expect(box().placeholder).toBe("Message the agent. It stays paused until you continue.");
    expect(invoke).not.toHaveBeenCalledWith("chat_continue", expect.anything());
    expect(invoke).not.toHaveBeenCalledWith("chat_send", expect.anything());
  });

  it("shows the call that was waiting as did not finish, not as running, and the call that finished as done", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: working, skipped: 0, live: false } });
    render(<ChatView />);
    await waitFor(() => expect(banner()).not.toBeNull());
    expect(toolRows()).toEqual([
      ["done", "connection_openYou allowed it"],
      ["cut_off", "web_click Did not finish"],
    ]);
    expect(document.querySelector("[data-cv-chat-tool] .animate-spin")).toBeNull();
  });

  it("keeps the call spinning in a saved chat whose reply still runs in the app", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: working, skipped: 0, live: true } });
    render(<ChatView />);
    await waitFor(() => expect(toolRows()).toHaveLength(2));
    expect(toolRows()[1]).toEqual(["running", "web_click"]);
    expect(document.querySelector("[data-cv-chat-tool='running'] .animate-spin")).not.toBeNull();
  });

  it("carries on with Continue, and the banner goes", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: working, skipped: 0, live: false } });
    render(<ChatView />);
    await waitFor(() => expect(banner()).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_continue", { chatId: SAVED_ID }));
    await waitFor(() => expect(banner()).toBeNull());
    expect(status()).not.toBe("paused");
  });

  it("carries on with the message typed in, which changes the plan", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: working, skipped: 0, live: false } });
    render(<ChatView />);
    await waitFor(() => expect(banner()).not.toBeNull());
    typeAndSend("Use port 51820 instead.");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_continue", { chatId: SAVED_ID, text: "Use port 51820 instead." }));
    expect(invoke).not.toHaveBeenCalledWith("chat_send", expect.anything());
    await waitFor(() => expect(banner()).toBeNull());
  });

  it("stays paused, with the message back in the box, when it cannot carry on", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: working, skipped: 0, live: false } };
      if (channel === "chat_continue") throw new Error("Conduit needs Claude Code 2.1.335 or newer.");
      return undefined;
    });
    render(<ChatView />);
    await waitFor(() => expect(banner()).not.toBeNull());
    typeAndSend("go on");
    expect(await screen.findByText("Conduit needs Claude Code 2.1.335 or newer.")).toBeInTheDocument();
    expect(banner()).not.toBeNull();
    expect(box().value).toBe("go on");
  });

  it("is not paused when it was not working, or has no conversation to carry on", async () => {
    savedLatest({ status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "claude", events: working.slice(1), skipped: 0, live: false } });
    render(<ChatView />);
    expect(await inTranscript("Set up the router VPN")).toBeInTheDocument();
    expect(banner()).toBeNull();
    expect(status()).toBe("ended");
  });
});
