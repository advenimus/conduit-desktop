/** A chat keeps the provider it started on; the model changes where the provider allows it; a chat can start about an asset. */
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

import { inTranscript } from "./inTranscript";
import { checkedModel, menu, modelRow, modelValues, openFlyout, openPicker, pickModel, pickerButton } from "./pickerKit";
import ChatView from "../ChatView";
import { savedTranscript, startChatAbout, useChatStore } from "../../../stores/chatStore";

const initial = useChatStore.getState();
const NAS = { asset: { id: "e-1", name: "nas-01", type: "ssh" }, vault: { id: "v-1", name: "Personal" } };

function emit(chatId: string, event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId, event } }));
}

const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;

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
      context: { kind: "carry_over", from: "claude", summary: "User: Check the backups\nClaude: They passed.", chatId: "chat-1" },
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

describe("the provider in the model button", () => {
  const provider = () => pickerButton()!.querySelector("[data-cv-chat-provider]")!.textContent;

  it("switches a new chat to a model of the other provider, with the start view following", () => {
    render(<ChatView />);
    expect(provider()).toBe("Claude");
    pickModel("codex", "gpt-6-luna");
    expect(useChatStore.getState().transcript).toMatchObject({ provider: "codex", model: "gpt-6-luna" });
    expect(screen.getByText("Chat with Codex")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Codex" })).toBeChecked();
    expect(provider()).toBe("Codex");
    expect(checkedModel("codex")).toBe("gpt-6-luna");
  });

  it("follows the start view's choice and clears a model picked for the other provider", () => {
    render(<ChatView />);
    pickModel("claude", "sonnet");
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    expect(provider()).toBe("Codex");
    expect(checkedModel("codex")).toBe("");
  });

  it("starts the chat on the provider and model picked", async () => {
    render(<ChatView />);
    pickModel("codex", "");
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "codex" });
  });

  it("keeps the vaults a new chat reaches when the provider changes", () => {
    render(<ChatView />);
    act(() => useChatStore.setState((s) => ({ transcript: { ...s.transcript, reach: { kind: "chosen", vaults: [{ id: "v-1", name: "Personal" }] } } })));
    pickModel("codex", "");
    expect(useChatStore.getState().transcript.reach).toEqual({ kind: "chosen", vaults: [{ id: "v-1", name: "Personal" }] });
  });

  it("starts a new chat on the other provider from a started one, told a summary of it", async () => {
    render(<ChatView />);
    await typeAndSend("Check the backups");
    emit("chat-1", { type: "user_message", text: "Check the backups" });
    emit("chat-1", { type: "turn_ended", outcome: "done" });
    expect(within(openFlyout("codex")).getByText("Codex can't pick up this chat as it is. Picking a Codex model starts a new Codex chat with a summary of this one.")).toBeInTheDocument();
    pickModel("codex", "gpt-6.1-sol");
    expect(await screen.findByText("Summary of the Claude chat")).toBeInTheDocument();
    expect(useChatStore.getState()).toMatchObject({ chatId: null, transcript: { provider: "codex", model: "gpt-6.1-sol" } });
    expect(useChatStore.getState().parked["chat-1"]).toBeDefined();
  });

  it("does not switch while a reply is coming", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    expect(modelRow("codex", "gpt-6-luna")).toBeDisabled();
    expect(within(openFlyout("codex")).getByText("Wait for the reply to finish to switch to Codex.")).toBeInTheDocument();
  });

  it("names the sign-in of a started chat in the menu", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    emit("chat-1", { type: "sign_in", label: "Claude subscription" });
    expect(openPicker().querySelector("[data-cv-chat-sign-in]")).toHaveTextContent("Signed in with Claude subscription");
  });
});

describe("a Claude model switch", () => {
  it("shows a note in the chat", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    const choices = [{ value: "claude-haiku-5-5", label: "Haiku", efforts: [] }];
    emit("chat-1", { type: "user_message", text: "hello" });
    emit("chat-1", { type: "model", current: null, choices });
    emit("chat-1", { type: "turn_ended", outcome: "done" });
    pickModel("claude", "claude-haiku-5-5");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_set_model", { chatId: "chat-1", model: "claude-haiku-5-5" }));
    emit("chat-1", { type: "model", current: "claude-haiku-5-5", choices, switched: true });
    expect(await inTranscript("Switched to Haiku.")).toBeInTheDocument();
  });
});

describe("the model of a Codex chat", () => {
  it("is chosen before the chat starts and changes mid chat, from the next message", async () => {
    render(<ChatView />);
    fireEvent.click(screen.getByRole("radio", { name: "Codex" }));
    expect(modelValues("codex")).toEqual(["", "gpt-6-luna", "gpt-6.1-sol"]);
    pickModel("codex", "gpt-6-luna");
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "codex", model: "gpt-6-luna" });

    emit("chat-1", { type: "conversation", id: "thread-1", model: "gpt-6-luna" });
    emit("chat-1", { type: "user_message", text: "hello" });
    expect(modelValues("codex")).toEqual(["gpt-6-luna", "gpt-6.1-sol"]);
    expect(within(menu()).queryByText(/keeps the model/)).toBeNull();
    expect(pickerButton()).toHaveTextContent("gpt-6-luna");
    pickModel("codex", "gpt-6.1-sol");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_set_model", { chatId: "chat-1", model: "gpt-6.1-sol" }));
    emit("chat-1", { type: "model", current: "gpt-6.1-sol", choices: [], switched: true });
    expect(pickerButton()).toHaveTextContent("gpt-6.1-sol");
    expect(await inTranscript("Switched to gpt-6.1-sol. The reply that is running finishes on gpt-6-luna.")).toBeInTheDocument();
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
    expect(pickerButton()).toHaveAttribute("data-cv-chat-model", "gpt-6-luna");
    expect(pickerButton()).toHaveTextContent("gpt-6-luna");
  });
});

describe("the model of a Claude chat", () => {
  it("is chosen before the chat starts, with a line on each model, and the first message uses it", async () => {
    render(<ChatView />);
    expect(modelValues("claude")).toEqual(["", "opus", "sonnet", "haiku"]);
    expect(checkedModel("claude")).toBe("");
    expect(within(modelRow("claude", "sonnet")).getByText("Fast and capable, for everyday work")).toBeInTheDocument();
    pickModel("claude", "sonnet");
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude", model: "sonnet" });
    emit("chat-1", { type: "user_message", text: "hello" });
    expect(modelValues("claude")).toEqual(["sonnet"]);
    expect(within(menu()).getByText("The model can change once Claude Code has started, after your first message.")).toBeInTheDocument();
    expect(pickerButton()).toHaveTextContent("Sonnet");
  });

  it("starts on the provider's default when no model is picked", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude" });
  });

  it("keeps showing the picked model when the live list does not name it", async () => {
    render(<ChatView />);
    pickModel("claude", "opus");
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    emit("chat-1", { type: "model", current: "opus", choices: [{ value: "default", label: "Default (recommended)" }, { value: "haiku", label: "Haiku" }] });
    expect(checkedModel("claude")).toBe("opus");
    expect(within(menu()).getByText("Opus")).toBeInTheDocument();
  });

  it("can change once Claude Code has listed its models", async () => {
    render(<ChatView />);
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
    expect(modelValues("claude")).toEqual(["default", "haiku"]);
    expect(checkedModel("claude")).toBe("default");
    pickModel("claude", "haiku");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_set_model", { chatId: "chat-1", model: "haiku" }));
  });

  it("lists Claude Code's current models in the menu and its older ones under More models", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    emit("chat-1", { type: "user_message", text: "hello" });
    emit("chat-1", {
      type: "model",
      current: "sonnet",
      choices: [
        { value: "default", label: "Default (recommended)", description: "Opus 5.5 · For complex work and everyday tasks" },
        { value: "opus", label: "Opus 5.5", description: "For complex work and everyday tasks" },
        { value: "fable", label: "Fable 5.2", description: "For your toughest challenges" },
        { value: "sonnet", label: "Sonnet 5.5", description: "Most efficient for simpler tasks" },
        { value: "haiku", label: "Haiku 5.5", description: "Fastest for quick answers" },
        { value: "claude-fable-5-1", label: "Fable 5.1", description: "For your toughest challenges" },
        { value: "claude-opus-4-8", label: "Opus 4.8", description: "For complex work and everyday tasks" },
        { value: "claude-mythos-5-2", label: "Mythos 5.2" },
      ],
    });
    const shown = openPicker();
    expect([...shown.querySelectorAll("[data-cv-chat-model-option]")].map((r) => r.getAttribute("data-cv-chat-model-option"))).toEqual(["default", "opus", "fable", "sonnet", "haiku"]);
    expect(within(modelRow("claude", "fable")).getByText("For your toughest challenges")).toBeInTheDocument();
    expect(checkedModel("claude")).toBe("sonnet");
    const more = openFlyout("more");
    expect(screen.getByRole("menu", { name: "More models" })).toBe(more.querySelector("[role=menu]"));
    expect([...more.querySelectorAll("[data-cv-chat-model-option]")].map((r) => r.textContent)).toEqual(["Fable 5.1", "Opus 4.8", "Mythos 5.2"]);

    pickModel("claude", "claude-opus-4-8");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_set_model", { chatId: "chat-1", model: "claude-opus-4-8" }));
    emit("chat-1", { type: "model", current: "claude-opus-4-8", choices: useChatStore.getState().transcript.modelChoices });
    const reopened = openPicker();
    expect(reopened.querySelector('[data-cv-chat-flyout="more"]')).toHaveTextContent("Opus 4.8");
    await waitFor(() => expect(document.activeElement).toBe(reopened.querySelector('[data-cv-chat-flyout="more"]')));
    expect(checkedModel("claude")).toBe("claude-opus-4-8");
  });

  it("has no More models row when every model is current", () => {
    render(<ChatView />);
    expect(openPicker().querySelector('[data-cv-chat-flyout="more"]')).toBeNull();
  });

  it("says why the model did not change", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    emit("chat-1", { type: "model", current: null, choices: [{ value: "default", label: "Default" }, { value: "haiku", label: "Haiku" }] });
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_set_model") throw new Error("This chat has ended. Start a new chat to go on.");
      return undefined;
    });
    pickModel("claude", "haiku");
    expect(await screen.findByRole("alert")).toHaveTextContent("This chat has ended.");
  });

  it("cannot change once the chat ended", async () => {
    render(<ChatView />);
    await typeAndSend("hello");
    emit("chat-1", { type: "model", current: null, choices: [{ value: "default", label: "Default" }, { value: "haiku", label: "Haiku" }] });
    emit("chat-1", { type: "ended" });
    expect(modelRow("claude", "haiku")).toBeDisabled();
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
