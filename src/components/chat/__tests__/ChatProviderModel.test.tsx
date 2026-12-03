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

import ChatView from "../ChatView";
import { startChatAbout, useChatStore } from "../../../stores/chatStore";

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
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_close", { chatId: "chat-1" }));
    expect(screen.getByText("Summary of the Claude chat")).toBeInTheDocument();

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

describe("the model of a Claude chat", () => {
  it("can change once Claude Code has listed its models", async () => {
    render(<ChatView />);
    expect(model()).toBeNull();
    expect(screen.getByText("Default model")).toBeInTheDocument();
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
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude", context: { kind: "asset", ...NAS } });
    expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "Why is the pool degraded?" });

    emit("chat-1", { type: "user_message", text: "Why is the pool degraded?", context: "About nas-01 in Personal" });
    expect(screen.getByText("Why is the pool degraded?")).toBeInTheDocument();
    expect(screen.getAllByText("About nas-01 in Personal")).toHaveLength(1);
  });

  it("closes the open chat it replaces", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    emit("chat-1", { type: "turn_ended", outcome: "done" });
    await act(async () => void (await startChatAbout(NAS)));
    expect(invoke).toHaveBeenCalledWith("chat_close", { chatId: "chat-1" });
    expect(useChatStore.getState().chatId).toBeNull();
  });

  it("does not replace a chat whose reply is still running", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    let started = true;
    await act(async () => void (started = await startChatAbout(NAS)));
    expect(started).toBe(false);
    expect(useChatStore.getState().chatId).toBe("chat-1");
    expect(invoke).not.toHaveBeenCalledWith("chat_close", expect.anything());
  });
});
