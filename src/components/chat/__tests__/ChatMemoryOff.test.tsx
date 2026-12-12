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
import { useMemorySwitchStore } from "../../../stores/memorySwitchStore";

const initial = useChatStore.getState();
const initialSwitch = useMemorySwitchStore.getState();

function emit(event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId: "chat-1", event } }));
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: null };
    return channel === "chat_start" ? { chatId: "chat-1" } : undefined;
  });
  useChatStore.setState(initial, true);
  useMemorySwitchStore.setState(initialSwitch, true);
});

const choice = () => screen.queryByRole("button", { name: "Don't use memory" });
const tag = () => document.querySelector("[data-cv-chat-memory-off]");

function send(text: string) {
  const box = screen.getByRole("textbox", { name: "Message" });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
}

describe("starting a chat with memory off", () => {
  it("offers \"Don't use memory\" in a new chat, off by default, and starts the chat with memory", async () => {
    render(<ChatView />);
    expect(choice()).toHaveAttribute("aria-pressed", "false");
    expect(tag()).toBeNull();
    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude" }));
  });

  it("starts the chat with memory off once the user picks it, and shows the tag", async () => {
    render(<ChatView />);
    fireEvent.click(choice()!);
    expect(choice()).toHaveAttribute("aria-pressed", "true");
    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude", memoryOff: true }));
    emit({ type: "memory_off" });
    emit({ type: "user_message", text: "hi" });
    expect(tag()).toHaveTextContent("Memory off");
    expect(tag()).toHaveAttribute("title", "Memory is off in this chat.");
  });

  it("shows the tag as soon as the chat starts, and takes the choice away: it is fixed for the chat", async () => {
    render(<ChatView />);
    fireEvent.click(choice()!);
    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
    expect(tag()).not.toBeNull();
    expect(choice()).toBeNull();
  });

  it("can be switched back before the chat starts", async () => {
    render(<ChatView />);
    fireEvent.click(choice()!);
    fireEvent.click(choice()!);
    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude" }));
  });

  it("gives a chat with memory no tag and no choice once it started", async () => {
    render(<ChatView />);
    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
    emit({ type: "user_message", text: "hi" });
    expect(tag()).toBeNull();
    expect(choice()).toBeNull();
  });

  it("is off again for the next new chat", async () => {
    render(<ChatView />);
    fireEvent.click(choice()!);
    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
    await act(async () => useChatStore.getState().newChat());
    expect(choice()).toHaveAttribute("aria-pressed", "false");
    expect(tag()).toBeNull();
  });

  it("shows the tag on a saved chat that was started with memory off", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_saved_latest") {
        return { status: "saved", damaged: 0, chat: { chatId: "chat-1", provider: "claude", events: [{ type: "memory_off" }, { type: "user_message", text: "hi" }, { type: "turn_ended", outcome: "done" }] } };
      }
      return undefined;
    });
    render(<ChatView />);
    await waitFor(() => expect(tag()).not.toBeNull());
    expect(choice()).toBeNull();
  });

  it("keeps memory off when the user continues the chat in the other provider", async () => {
    render(<ChatView />);
    fireEvent.click(choice()!);
    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
    emit({ type: "user_message", text: "hi" });
    emit({ type: "turn_ended", outcome: "done" });
    await act(async () => useChatStore.getState().continueIn("codex"));
    expect(choice()).toHaveAttribute("aria-pressed", "true");
  });
});

const MEMORY_OFF_ON_THIS_COMPUTER = "Memory is off on this computer. Turn it back on in Settings, Memory.";

function switchIs(useMemory: boolean) {
  const base = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (channel: string, ...rest: unknown[]) => (channel === "memory_settings_get" ? { useMemory, home: null } : base(channel, ...rest)));
}

describe("the Use memory switch in Settings, Memory", () => {
  it("puts the Memory off tag on a new chat while the switch is off, with a tooltip that says where to turn it on", async () => {
    switchIs(false);
    render(<ChatView />);
    await waitFor(() => expect(tag()).not.toBeNull());
    expect(tag()).toHaveTextContent("Memory off");
    expect(tag()).toHaveAttribute("title", MEMORY_OFF_ON_THIS_COMPUTER);
  });

  it("puts it on a started chat as well, though the chat did not choose memory off", async () => {
    switchIs(false);
    render(<ChatView />);
    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
    emit({ type: "user_message", text: "hi" });
    await waitFor(() => expect(tag()).toHaveAttribute("title", MEMORY_OFF_ON_THIS_COMPUTER));
  });

  it("keeps the chat's own tooltip for a chat that chose memory off, since the switch would not turn that chat's memory on", async () => {
    switchIs(false);
    render(<ChatView />);
    fireEvent.click(choice()!);
    send("hi");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
    emit({ type: "memory_off" });
    emit({ type: "user_message", text: "hi" });
    expect(tag()).toHaveAttribute("title", "Memory is off in this chat.");
  });

  it("shows no tag while the switch is on, and drops it when the switch is turned back on", async () => {
    switchIs(true);
    render(<ChatView />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("memory_settings_get"));
    expect(tag()).toBeNull();
    act(() => useMemorySwitchStore.getState().set(false));
    expect(tag()).not.toBeNull();
    act(() => useMemorySwitchStore.getState().set(true));
    expect(tag()).toBeNull();
  });

  it("shows no tag when the setting cannot be read", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "memory_settings_get") throw new Error("not ready");
      if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: null };
      return undefined;
    });
    render(<ChatView />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("memory_settings_get"));
    expect(tag()).toBeNull();
  });
});
