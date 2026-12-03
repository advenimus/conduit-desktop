import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent } from "../../../lib/chatEvents";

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

import ChatView from "../ChatView";
import { useChatStore } from "../../../stores/chatStore";

const initial = useChatStore.getState();

function emit(chatId: string, event: ChatEvent) {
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
  invoke.mockImplementation(async (channel: string) => (channel === "chat_start" ? { chatId: "chat-1" } : undefined));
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
    expect(screen.getByText("Which hosts are down?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    emit("chat-1", { type: "text_delta", text: "are down." });
    emit("chat-1", { type: "turn_ended", outcome: "done" });
    expect(screen.getByText("None are down.")).toBeInTheDocument();
    fireEvent.change(box(), { target: { value: "Thanks" } });
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("shows the message while Claude Code starts, once", async () => {
    let sent!: () => void;
    invoke.mockImplementation(async (channel: string) => {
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
    expect(screen.getAllByText("Which hosts are down?")).toHaveLength(1);
    await act(async () => sent());
    expect(screen.getAllByText("Which hosts are down?")).toHaveLength(1);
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
    expect(screen.getByText("Hi from Codex.")).toBeInTheDocument();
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
      if (channel === "chat_start") return { chatId: "chat-1" };
      if (channel === "chat_send") throw new Error("Claude Code is not installed on this computer.");
      return undefined;
    });
    render(<ChatView />);
    typeAndSend("hello");
    expect(await screen.findByText("Claude Code is not installed on this computer.")).toBeInTheDocument();
    expect(box().value).toBe("hello");
  });

  it("ignores events of another chat", async () => {
    render(<ChatView />);
    typeAndSend("mine");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
    emit("chat-9", { type: "user_message", text: "not mine" });
    expect(screen.queryByText("not mine")).not.toBeInTheDocument();
  });

  it("New chat closes the open chat and empties the pane", async () => {
    render(<ChatView />);
    typeAndSend("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
    emit("chat-1", { type: "user_message", text: "hi" });
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_close", { chatId: "chat-1" }));
    expect(screen.queryByText("hi")).not.toBeInTheDocument();
    expect(screen.getByText("Chat with Claude")).toBeInTheDocument();
  });
});
