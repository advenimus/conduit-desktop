/** A new chat starts on the provider, model and effort set under Settings > AI > New chats; the model button works from the keyboard. */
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
import { useSettingsStore } from "../../../stores/settingsStore";
import { NO_CHAT_DEFAULTS, readChatDefaults } from "../../../lib/chatContext";
import { checkedEffort, checkedModel, menu, openPicker, pickModel, pickerButton } from "./pickerKit";

const initial = useChatStore.getState();

const DEFAULTS = readChatDefaults({
  provider: "codex",
  models: { claude: "opus", codex: "gpt-6.1-sol" },
  efforts: { claude: { opus: "max", sonnet: "low" }, codex: { "gpt-6.1-sol": "high" } },
});

function emit(chatId: string, event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId, event } }));
}

const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;

async function typeAndSend(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.objectContaining({ text })));
}

function setDefaults(defaults = DEFAULTS) {
  act(() => useSettingsStore.setState({ chatDefaults: defaults }));
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  let n = 0;
  invoke.mockImplementation(async (channel: string) => (channel === "chat_start" ? { chatId: `chat-${++n}` } : undefined));
  useSettingsStore.setState({ chatDefaults: NO_CHAT_DEFAULTS });
  useChatStore.setState(initial, true);
});

describe("a new chat with defaults set", () => {
  it("starts on the provider, model and effort set, and sends them with the first message", async () => {
    setDefaults();
    render(<ChatView />);
    expect(useChatStore.getState().transcript).toMatchObject({ provider: "codex", model: "gpt-6.1-sol", effort: "high" });
    expect(pickerButton()).toHaveTextContent("gpt-6.1-sol");
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "codex", model: "gpt-6.1-sol", effort: "high" });
  });

  it("takes the other provider's own default model and effort when switched to it", () => {
    setDefaults();
    render(<ChatView />);
    fireEvent.click(screen.getByRole("radio", { name: "Claude" }));
    expect(useChatStore.getState().transcript).toMatchObject({ provider: "claude", model: "opus", effort: "max" });
  });

  it("brings the effort set for a model when that model is picked", () => {
    setDefaults();
    render(<ChatView />);
    fireEvent.click(screen.getByRole("radio", { name: "Claude" }));
    pickModel("claude", "sonnet");
    expect(useChatStore.getState().transcript).toMatchObject({ model: "sonnet", effort: "low" });
    expect(checkedEffort()).toBe("low");
  });

  it("starts on the provider set, not the last chat's, and says nothing about carrying one over", async () => {
    setDefaults(readChatDefaults({ provider: "claude" }));
    render(<ChatView />);
    pickModel("codex", "");
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(useChatStore.getState().chatId).toBeNull());
    expect(useChatStore.getState().transcript.provider).toBe("claude");
    expect(document.querySelector("[data-cv-chat-carried]")).toBeNull();
  });

  it("starts on the last chat's provider while none is set, as before", async () => {
    render(<ChatView />);
    pickModel("codex", "");
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(useChatStore.getState().chatId).toBeNull());
    expect(useChatStore.getState().transcript).toMatchObject({ provider: "codex", model: null, effort: null });
    expect(document.querySelector("[data-cv-chat-carried]")).not.toBeNull();
  });

  it("follows a Settings change while it is untouched, and keeps what the user picked", () => {
    render(<ChatView />);
    setDefaults();
    expect(useChatStore.getState().transcript).toMatchObject({ provider: "codex", model: "gpt-6.1-sol", effort: "high" });
    pickModel("codex", "gpt-6-luna");
    setDefaults(readChatDefaults({ provider: "claude" }));
    expect(useChatStore.getState().transcript).toMatchObject({ provider: "codex", model: "gpt-6-luna" });
  });

  it("leaves a started chat alone when Settings change", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    setDefaults();
    expect(useChatStore.getState().transcript).toMatchObject({ provider: "claude", model: null });
  });
});

describe("the model button from the keyboard", () => {
  it("opens on the ticked model and moves with the arrow keys", () => {
    render(<ChatView />);
    pickModel("claude", "sonnet");
    openPicker();
    expect(document.activeElement).toBe(menu().querySelector('[data-cv-chat-model-option="sonnet"]'));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(menu().querySelector('[data-cv-chat-model-option="haiku"]'));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(menu().querySelector('[data-cv-chat-model-option="opus"]'));
  });

  it("moves between effort levels with Left and Right", () => {
    render(<ChatView />);
    openPicker();
    const chip = (v: string) => menu().querySelector(`[data-cv-chat-effort-option="${v}"]`) as HTMLElement;
    act(() => chip("medium").focus());
    fireEvent.keyDown(chip("medium"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(chip("high"));
    fireEvent.keyDown(chip("high"), { key: "ArrowLeft" });
    fireEvent.keyDown(chip("medium"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(chip("low"));
  });

  it("closes on Escape and puts the focus back in the message box", async () => {
    render(<ChatView />);
    openPicker();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(pickerButton()).toHaveAttribute("aria-expanded", "false"));
    await waitFor(() => expect(document.activeElement).toBe(box()));
    expect(checkedModel("claude")).toBe("");
  });

  it("closes after a pick and puts the focus back in the message box", async () => {
    render(<ChatView />);
    pickModel("claude", "haiku");
    await waitFor(() => expect(pickerButton()).toHaveAttribute("aria-expanded", "false"));
    await waitFor(() => expect(document.activeElement).toBe(box()));
  });
});
