/** A chat keeps the provider it started on; the model changes where the provider allows it; a chat can start about an asset. */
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

import { inTranscript } from "./inTranscript";
import ChatView from "../ChatView";
import { savedTranscript, startChatAbout, useChatStore } from "../../../stores/chatStore";

const initial = useChatStore.getState();
const NAS = { asset: { id: "e-1", name: "nas-01", type: "ssh" }, vault: { id: "v-1", name: "Personal" } };

function emit(chatId: string, event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId, event } }));
}

const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
const model = () => screen.queryByRole("combobox", { name: "Model" }) as HTMLSelectElement | null;

async function typeAndSend(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.objectContaining({ text })));
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  let n = 0;
  invoke.mockImplementation(async (channel: string) => (channel === "chat_start" ? { chatId: `chat-${++n}` } : undefined));
  useChatStore.setState(initial, true);
});

describe("the provider of a chat", () => {
  it("can be chosen only before the chat starts", async () => {
    render(<ChatView />);
    expect(screen.getByRole("radiogroup", { name: "Provider" })).toBeInTheDocument();
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    expect(screen.queryByRole("radiogroup", { name: "Provider" })).toBeNull();
    useChatStore.getState().chooseProvider("codex");
    expect(useChatStore.getState().transcript.provider).toBe("claude");
  });

  it("switches by starting a new chat on the other provider that carries a summary of this one", async () => {
    render(<ChatView />);
    await typeAndSend("Check the backups");
    emit("chat-1", { type: "user_message", text: "Check the backups" });
    emit("chat-1", { type: "text_delta", text: "They passed." });
    emit("chat-1", { type: "turn_ended", outcome: "done" });

    fireEvent.click(screen.getByRole("button", { name: "Continue in Codex" }));
    expect(await screen.findByText("Summary of the Claude chat")).toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalledWith("chat_close", expect.anything());
    expect(useChatStore.getState().parked["chat-1"]).toBeDefined();

    await typeAndSend("Go on");
    expect(invoke).toHaveBeenCalledWith("chat_start", {
      provider: "codex",
      context: { kind: "carry_over", from: "claude", summary: "User: Check the backups\nClaude: They passed." },
    });
  });

  it("can start the new chat without the summary", async () => {
    render(<ChatView />);
    await typeAndSend("Check the backups");
    emit("chat-1", { type: "user_message", text: "Check the backups" });
    emit("chat-1", { type: "turn_ended", outcome: "done" });
    fireEvent.click(screen.getByRole("button", { name: "Continue in Codex" }));
    await waitFor(() => expect(screen.getByText("Summary of the Claude chat")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Leave out Summary of the Claude chat" }));
    await typeAndSend("Start fresh");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "codex" });
  });
});

describe("the provider in the chat's top bar", () => {
  const provider = () => screen.queryByRole("combobox", { name: "Provider" }) as HTMLSelectElement | null;
  const chip = () => document.querySelector("[data-cv-chat-header] [data-cv-chat-provider]");

  it("is chosen from the top bar of a new chat, with the start view following", () => {
    render(<ChatView />);
    expect(provider()!.value).toBe("claude");
    expect(chip()).toBeNull();
    fireEvent.change(provider()!, { target: { value: "codex" } });
    expect(useChatStore.getState().transcript.provider).toBe("codex");
    expect(screen.getByText("Chat with Codex")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Codex" })).toBeChecked();
    expect([...model()!.options].map((o) => o.value)).toEqual(["", "gpt-6-luna", "gpt-6.1-sol"]);
  });

  it("follows the start view's choice and clears a model picked for the other provider", () => {
    render(<ChatView />);
    fireEvent.change(model()!, { target: { value: "sonnet" } });
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    expect(provider()!.value).toBe("codex");
    expect(model()!.value).toBe("");
  });

  it("starts the chat on the provider chosen in the top bar", async () => {
    render(<ChatView />);
    fireEvent.change(provider()!, { target: { value: "codex" } });
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "codex" });
  });

  it("is shown as fixed once the chat has started, saying where to use the other provider", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    expect(provider()).toBeNull();
    expect(chip()).toHaveTextContent("Claude");
    expect(chip()).toHaveAttribute("title", "Start a new chat to use Codex");
  });

  it("names Claude as the other provider in a Codex chat", async () => {
    render(<ChatView />);
    fireEvent.change(provider()!, { target: { value: "codex" } });
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    expect(chip()).toHaveAttribute("title", "Start a new chat to use Claude");
  });
});

describe("the model of a Codex chat", () => {
  it("is chosen before the chat starts and then kept", async () => {
    render(<ChatView />);
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    expect([...model()!.options].map((o) => o.value)).toEqual(["", "gpt-6-luna", "gpt-6.1-sol"]);
    fireEvent.change(model()!, { target: { value: "gpt-6-luna" } });
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "codex", model: "gpt-6-luna" });

    emit("chat-1", { type: "user_message", text: "hello" });
    expect(model()).toBeNull();
    expect(screen.getByTitle("A Codex chat keeps the model it started with. Start a new chat to use another model.")).toHaveTextContent("gpt-6-luna");
  });
});

describe("the model of a saved Codex chat", () => {
  it("is shown after a restart as the one the chat started on", () => {
    const chat = {
      chatId: "c1",
      provider: "codex" as const,
      live: false,
      skipped: 0,
      events: [{ type: "conversation" as const, id: "thread-1", model: "gpt-6-luna" }, { type: "user_message" as const, text: "hi" }],
    };
    useChatStore.setState({ chatId: "c1", transcript: savedTranscript(chat) });
    render(<ChatView />);
    expect(screen.getByTitle("A Codex chat keeps the model it started with. Start a new chat to use another model.")).toHaveTextContent("gpt-6-luna");
  });
});

describe("the model of a Claude chat", () => {
  it("is chosen before the chat starts and the first message uses it", async () => {
    render(<ChatView />);
    expect([...model()!.options].map((o) => o.value)).toEqual(["", "opus", "sonnet", "haiku"]);
    expect(model()!.value).toBe("");
    fireEvent.change(model()!, { target: { value: "sonnet" } });
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude", model: "sonnet" });
    emit("chat-1", { type: "user_message", text: "hello" });
    expect(model()).toBeNull();
    expect(screen.getByTitle("The model can change once Claude Code has started, after your first message.")).toHaveTextContent("Sonnet");
  });

  it("starts on the provider's default when no model is picked", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude" });
  });

  it("keeps showing the picked model when the live list does not name it", async () => {
    render(<ChatView />);
    fireEvent.change(model()!, { target: { value: "opus" } });
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    emit("chat-1", { type: "model", current: "opus", choices: [{ value: "default", label: "Default (recommended)" }, { value: "haiku", label: "Haiku" }] });
    expect(model()!.value).toBe("opus");
    expect(screen.getByRole("option", { name: "Opus" })).toBeInTheDocument();
  });

  it("can change once Claude Code has listed its models", async () => {
    render(<ChatView />);
    expect(screen.getByRole("option", { name: "Default model" })).toBeInTheDocument();
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    emit("chat-1", {
      type: "model",
      current: null,
      choices: [
        { value: "default", label: "Default (recommended)" },
        { value: "haiku", label: "Haiku" },
      ],
    });
    expect(model()!.value).toBe("default");
    fireEvent.change(model()!, { target: { value: "haiku" } });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_set_model", { chatId: "chat-1", model: "haiku" }));
  });

  it("says why the model did not change", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    emit("chat-1", { type: "model", current: null, choices: [{ value: "default", label: "Default" }, { value: "haiku", label: "Haiku" }] });
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_set_model") throw new Error("This chat has ended. Start a new chat to go on.");
      return undefined;
    });
    fireEvent.change(model()!, { target: { value: "haiku" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("This chat has ended.");
  });
});

describe("a chat about an asset", () => {
  it("starts a new chat with the asset and its vault told ahead of the first message", async () => {
    render(<ChatView />);
    act(() => void startChatAbout(NAS));
    expect(await screen.findByText("About nas-01 in Personal")).toBeInTheDocument();
    await typeAndSend("Why is the pool degraded?");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude", context: { kind: "asset", ...NAS }, reach: [NAS.vault.id] });
    expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "Why is the pool degraded?" });

    emit("chat-1", { type: "user_message", text: "Why is the pool degraded?", context: "About nas-01 in Personal" });
    expect(await inTranscript("Why is the pool degraded?")).toBeInTheDocument();
    expect(screen.getAllByText("About nas-01 in Personal")).toHaveLength(1);
  });

  it("starts beside the open chat, which keeps running and keeps its words", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    await act(() => startChatAbout(NAS));
    expect(useChatStore.getState()).toMatchObject({ chatId: null, context: { kind: "asset", ...NAS } });
    expect(useChatStore.getState().parked["chat-1"]?.transcript.running).toBe(true);
    expect(invoke).not.toHaveBeenCalledWith("chat_close", expect.anything());
  });
});
