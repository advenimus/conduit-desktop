/** The effort of a chat is picked in the model button's menu, under the models: before the first message, and between replies. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
import { checkedEffort, effortChip, effortValues, menu, openFlyout, openPicker, pickEffort, pickModel, pickerButton } from "./pickerKit";
import { savedTranscript, useChatStore } from "../../../stores/chatStore";

const initial = useChatStore.getState();

function emit(chatId: string, event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId, event } }));
}

const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;

async function typeAndSend(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.objectContaining({ text })));
}

async function startedChat() {
  render(<ChatView />);
  await typeAndSend("hello");
  emit("chat-1", { type: "user_message", text: "hello" });
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  let n = 0;
  invoke.mockImplementation(async (channel: string) => (channel === "chat_start" ? { chatId: `chat-${++n}` } : undefined));
  useChatStore.setState(initial, true);
});

describe("the effort picker of a new chat", () => {
  it("is a row after the models that opens its levels beside the menu, and starts a Claude chat on Claude Code's own default", () => {
    render(<ChatView />);
    const shown = openPicker();
    const models = shown.querySelector("[data-cv-chat-model-option]")!;
    const row = shown.querySelector('[data-cv-chat-flyout="effort"]')!;
    expect(models.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row).toHaveTextContent("EffortDefault");
    expect(shown.querySelector("[data-cv-chat-effort-option]")).toBeNull();
    expect(within(openFlyout("effort")).getByText("Higher effort means more thorough answers, but takes longer and uses your limits faster.")).toBeInTheDocument();
    expect(screen.getByRole("menu", { name: "Effort" })).toBe(openFlyout("effort").querySelector("[role=menu]"));
    expect(effortValues()).toEqual(["", "low", "medium", "high", "xhigh", "max"]);
    expect(checkedEffort()).toBe("");
  });

  it("tags the provider's own default as recommended and Max as the one that uses limits fastest", () => {
    render(<ChatView />);
    const tagOf = (value: string) => effortChip(value).querySelector("[data-cv-chat-effort-tag]")?.textContent ?? null;
    expect(["", "low", "medium", "high", "xhigh", "max"].map(tagOf)).toEqual(["Recommended", null, null, null, null, "Uses limits fastest"]);
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    expect(["low", "medium", "high", "xhigh", "max"].map(tagOf)).toEqual([null, "Recommended", null, null, "Uses limits fastest"]);
  });

  it("shows the effort picked on its row in the menu", () => {
    render(<ChatView />);
    pickEffort("xhigh");
    expect(openPicker().querySelector('[data-cv-chat-flyout="effort"]')).toHaveTextContent("Extra high");
  });

  it("starts a Codex chat on medium, with no default entry of its own", () => {
    render(<ChatView />);
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    expect(effortValues()).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(checkedEffort()).toBe("medium");
  });

  it("names each level in plain words", () => {
    render(<ChatView />);
    const names = [...openFlyout("effort").querySelectorAll("[data-cv-chat-effort-option]")].map((c) => c.firstElementChild!.firstElementChild!.textContent);
    expect(names).toEqual(["Default", "Low", "Medium", "High", "Extra high", "Max"]);
  });

  it("shows on the model button once it is not the default", () => {
    render(<ChatView />);
    expect(pickerButton()).not.toHaveTextContent("High");
    pickEffort("high");
    expect(pickerButton()).toHaveTextContent("High");
    expect(pickerButton()).toHaveAttribute("data-cv-chat-effort", "high");
  });

  it("sends the effort picked with the start of the chat", async () => {
    render(<ChatView />);
    pickEffort("xhigh");
    expect(useChatStore.getState().transcript.effort).toBe("xhigh");
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude", effort: "xhigh" });
  });

  it("sends a Codex effort that is not medium, and nothing for medium left as it is", async () => {
    render(<ChatView />);
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    pickEffort("high");
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "codex", effort: "high" });
  });

  it("sends no effort for a chat left on the default", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude" });
  });

  it("goes back to the default when the provider changes, as the model does", () => {
    render(<ChatView />);
    pickEffort("max");
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    expect(useChatStore.getState().transcript.effort).toBeNull();
    expect(checkedEffort()).toBe("medium");
  });

  it("stays when another model that takes it is picked", () => {
    render(<ChatView />);
    pickEffort("high");
    pickModel("claude", "opus");
    expect(useChatStore.getState().transcript).toMatchObject({ model: "opus", effort: "high" });
  });

  it("can be picked back to the default", async () => {
    render(<ChatView />);
    pickEffort("low");
    pickEffort("");
    expect(useChatStore.getState().transcript.effort).toBeNull();
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude" });
  });
});

describe("the effort picker of a chat that started", () => {
  it("changes the effort between replies and tells the main process", async () => {
    await startedChat();
    expect(effortChip("high")).toBeEnabled();
    pickEffort("high");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_set_effort", { chatId: "chat-1", effort: "high" }));
  });

  it("sends null when the user goes back to the default", async () => {
    await startedChat();
    emit("chat-1", { type: "effort", current: "max" });
    expect(checkedEffort()).toBe("max");
    pickEffort("");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_set_effort", { chatId: "chat-1", effort: null }));
  });

  it("shows the effort the chat says it runs at", async () => {
    await startedChat();
    emit("chat-1", { type: "effort", current: "xhigh" });
    expect(checkedEffort()).toBe("xhigh");
  });

  it("keeps showing the effort picked before the chat started", async () => {
    render(<ChatView />);
    pickEffort("low");
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    expect(checkedEffort()).toBe("low");
  });

  it("changes a Codex chat's effort too", async () => {
    render(<ChatView />);
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    pickEffort("max");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_set_effort", { chatId: "chat-1", effort: "max" }));
  });

  it("offers the levels of the model the chat's Claude Code listed, and none for a model without effort", async () => {
    await startedChat();
    emit("chat-1", {
      type: "model",
      current: "claude-opus-4-6",
      choices: [
        { value: "default", label: "Default", efforts: ["low", "medium", "high", "xhigh", "max"] },
        { value: "claude-opus-4-6", label: "Opus 4.6", efforts: ["low", "medium", "high", "max"] },
        { value: "claude-haiku-4-5-20251001", label: "Haiku 4.5", efforts: [] },
      ],
    });
    expect(effortValues()).toEqual(["", "low", "medium", "high", "max"]);
    emit("chat-1", { type: "model", current: "claude-haiku-4-5-20251001", choices: useChatStore.getState().transcript.modelChoices });
    expect(effortValues()).toBeNull();
    expect(within(openFlyout("effort")).getByText("This model has no effort setting.")).toBeInTheDocument();
    expect(menu().querySelector('[data-cv-chat-flyout="effort"]')).toHaveTextContent("None");
    emit("chat-1", { type: "model", current: null, choices: useChatStore.getState().transcript.modelChoices });
    expect(effortValues()).toEqual(["", "low", "medium", "high", "xhigh", "max"]);
  });

  it("is disabled once the chat ended", async () => {
    await startedChat();
    emit("chat-1", { type: "ended" });
    expect(effortChip("high")).toBeDisabled();
  });

  it("says why the effort did not change", async () => {
    await startedChat();
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_set_effort") throw new Error("That effort is not offered.");
      return undefined;
    });
    pickEffort("max");
    expect(await screen.findByRole("alert")).toHaveTextContent("That effort is not offered.");
  });
});

describe("the effort of a saved chat", () => {
  it("comes back with the chat after a restart", () => {
    const chat = { chatId: "c1", provider: "claude" as const, live: false, skipped: 0, events: [{ type: "effort" as const, current: "high" as const }, { type: "user_message" as const, text: "hi" }] };
    expect(savedTranscript(chat).effort).toBe("high");
  });

  it("is shown in the picker of the saved chat", () => {
    const chat = { chatId: "c1", provider: "codex" as const, live: false, skipped: 0, events: [{ type: "effort" as const, current: "xhigh" as const }, { type: "user_message" as const, text: "hi" }] };
    useChatStore.setState({ chatId: "c1", transcript: savedTranscript(chat) });
    render(<ChatView />);
    expect(checkedEffort()).toBe("xhigh");
  });
});
