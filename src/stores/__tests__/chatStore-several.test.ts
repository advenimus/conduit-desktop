/** Several chats at once: one shows in the Chat tab while the others keep running and keep their words. */
import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent } from "../../lib/chatEvents";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../lib/electron", () => ({ invoke, listen: vi.fn(), listenSync: vi.fn() }));

import { startChatAbout, useChatStore } from "../chatStore";
import { useTerminalChatStore } from "../terminalChatStore";

const initial = useChatStore.getState();
const SAVED = "0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10";

const emit = (chatId: string, event: ChatEvent) => act(() => useChatStore.getState().receive({ chatId, event }));
const shown = () => {
  const s = useChatStore.getState();
  return { chatId: s.chatId, messages: s.transcript.messages.map((m) => (m.role === "agent" ? m.blocks.map((b) => (b.kind === "text" ? b.text : b.kind)).join("") : m.role === "user" || m.role === "note" ? m.text : m.role)) };
};

let started: number;
beforeEach(() => {
  started = 0;
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => (channel === "chat_start" ? { chatId: `chat-${++started}` } : undefined));
  useChatStore.setState(initial, true);
  useTerminalChatStore.setState({ chats: [], openId: null });
});

async function startChat(text: string) {
  await act(() => useChatStore.getState().send(text));
  const chatId = useChatStore.getState().chatId!;
  emit(chatId, { type: "user_message", text });
  return chatId;
}

describe("several chats at once", () => {
  it("New chat leaves the open chat running; going back shows what it said meanwhile", async () => {
    const first = await startChat("Check the backups");
    await act(() => useChatStore.getState().newChat());
    expect(invoke).not.toHaveBeenCalledWith("chat_close", expect.anything());
    expect(shown()).toEqual({ chatId: null, messages: [] });

    const second = await startChat("Move the printer");
    emit(first, { type: "text_delta", text: "All four passed." });
    emit(first, { type: "turn_ended", outcome: "done" });
    expect(shown()).toEqual({ chatId: second, messages: ["Move the printer"] });

    await act(() => useChatStore.getState().openChat(first));
    expect(shown()).toEqual({ chatId: first, messages: ["Check the backups", "All four passed."] });
    expect(useChatStore.getState().transcript.running).toBe(false);
    await act(() => useChatStore.getState().openChat(second));
    expect(shown()).toEqual({ chatId: second, messages: ["Move the printer"] });
    expect(useChatStore.getState().transcript.running).toBe(true);
    expect(invoke.mock.calls.filter(([c]) => c === "chat_saved_read")).toEqual([]);
  });

  it("keeps a model or effort change that failed with the chat it was for, not the one shown when it failed", async () => {
    const first = await startChat("Check the backups");
    for (const [channel, choose] of [
      ["chat_set_model", () => useChatStore.getState().chooseModel("claude-opus-4-6")],
      ["chat_set_effort", () => useChatStore.getState().chooseEffort("high")],
    ] as const) {
      let refuse!: (err: Error) => void;
      invoke.mockImplementation(async (c: string) => {
        if (c === channel) await new Promise((_, reject) => (refuse = reject));
        return c === "chat_start" ? { chatId: `chat-${++started}` } : undefined;
      });
      if (useChatStore.getState().chatId !== first) await act(() => useChatStore.getState().openChat(first));
      const changing = choose();
      await act(() => useChatStore.getState().newChat());
      refuse(new Error("Codex does not offer that model in this chat."));
      await act(() => changing);
      expect(useChatStore.getState().sendError).toBeNull();
      expect(useChatStore.getState().parked[first]?.sendError).toBe("Codex does not offer that model in this chat.");
    }
  });

  it("opens a saved chat from the list by reading it", async () => {
    invoke.mockImplementation(async (channel: string) =>
      channel === "chat_saved_read"
        ? { chat: { chatId: SAVED, provider: "codex", events: [{ type: "user_message", text: "Old question" }, { type: "text_delta", text: "Old answer" }], skipped: 0, live: false } }
        : undefined,
    );
    await act(() => useChatStore.getState().openChat(SAVED));
    expect(invoke).toHaveBeenCalledWith("chat_saved_read", { chatId: SAVED });
    expect(shown()).toEqual({ chatId: SAVED, messages: ["Old question", "Old answer"] });
    expect(useChatStore.getState().transcript).toMatchObject({ provider: "codex", ended: true });
  });

  it("empties the pane when the chat to open is gone", async () => {
    invoke.mockImplementation(async () => ({ chat: null }));
    await act(() => useChatStore.getState().openChat(SAVED));
    expect(shown()).toEqual({ chatId: null, messages: [] });
  });

  it("keeps a first message in its own chat when the user moves on before the chat has started", async () => {
    let start!: () => void;
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_start") {
        await new Promise<void>((resolve) => (start = resolve));
        return { chatId: "chat-slow" };
      }
      return undefined;
    });
    let sending!: Promise<boolean>;
    act(() => void (sending = useChatStore.getState().send("First words")));
    await act(() => useChatStore.getState().newChat());
    await act(async () => {
      start();
      await sending;
    });
    expect(shown()).toEqual({ chatId: null, messages: [] });
    expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-slow", text: "First words" });
    emit("chat-slow", { type: "user_message", text: "First words" });
    await act(() => useChatStore.getState().openChat("chat-slow"));
    expect(shown()).toEqual({ chatId: "chat-slow", messages: ["First words"] });
  });

  it("starts a chat about an asset beside a chat that is still running", async () => {
    const first = await startChat("Check the backups");
    await act(() => startChatAbout({ asset: { id: "e-1", name: "nas-01", type: "ssh" }, vault: { id: "v-1", name: "Personal" } }));
    expect(useChatStore.getState()).toMatchObject({ chatId: null, context: { kind: "asset" } });
    expect(invoke).not.toHaveBeenCalledWith("chat_close", expect.anything());
    await act(() => useChatStore.getState().openChat(first));
    expect(useChatStore.getState().transcript.running).toBe(true);
  });

  it("shows a normal chat in place of a terminal chat that keeps running", async () => {
    act(() => useTerminalChatStore.getState().start("claude"));
    const terminal = useTerminalChatStore.getState().openId;
    expect(terminal).not.toBeNull();
    await act(() => useChatStore.getState().newChat());
    expect(useTerminalChatStore.getState()).toMatchObject({ openId: null, chats: [{ id: terminal, provider: "claude" }] });
  });

  it("forgets a deleted chat, emptying the pane when it was open", async () => {
    const first = await startChat("Check the backups");
    await act(() => useChatStore.getState().newChat());
    const second = await startChat("Move the printer");
    act(() => useChatStore.getState().forget(first));
    act(() => useChatStore.getState().forget(second));
    expect(shown()).toEqual({ chatId: null, messages: [] });
    expect(useChatStore.getState().parked).toEqual({});
  });
});
