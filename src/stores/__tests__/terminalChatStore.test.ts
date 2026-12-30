import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TERMINAL_CHATS_CHANGED_EVENT, useTerminalChatStore, watchTerminalChats } from "../terminalChatStore";

let listeners: Map<string, (payload: unknown) => void>;
let answerList: (value: unknown) => void;

beforeEach(() => {
  listeners = new Map();
  useTerminalChatStore.setState({ chats: [], openId: null, workingSessions: new Set() });
  vi.stubGlobal("electron", {
    on: vi.fn((channel: string, fn: (payload: unknown) => void) => {
      listeners.set(channel, fn);
      return () => listeners.delete(channel);
    }),
    invoke: vi.fn(() => new Promise((resolve) => { answerList = resolve; })),
  });
});

afterEach(() => vi.unstubAllGlobals());

const working = () => useTerminalChatStore.getState().chats.map((c) => c.working);

describe("which terminal chats work now", () => {
  it("follows the main process for the chat's own terminal only", async () => {
    const stop = watchTerminalChats();
    useTerminalChatStore.getState().start("claude");
    useTerminalChatStore.getState().attach(useTerminalChatStore.getState().chats[0].id, "pty-1");
    expect(working()).toEqual([false]);
    listeners.get(TERMINAL_CHATS_CHANGED_EVENT)!([{ sessionId: "pty-2", working: true, live: true }]);
    expect(working()).toEqual([false]);
    listeners.get(TERMINAL_CHATS_CHANGED_EVENT)!([{ sessionId: "pty-1", working: true, live: true }]);
    expect(working()).toEqual([true]);
    answerList([{ sessionId: "pty-1", working: false, live: false }]);
    await new Promise((r) => setTimeout(r, 0));
    // The list answered after a newer push: it is ignored.
    expect(working()).toEqual([true]);
    stop();
    expect(listeners.size).toBe(0);
  });

  it("takes the first list when nothing was pushed before it, and ignores a malformed push", async () => {
    watchTerminalChats();
    useTerminalChatStore.getState().start("codex");
    listeners.get(TERMINAL_CHATS_CHANGED_EVENT)!([{ sessionId: 1 }]);
    answerList([{ sessionId: "pty-9", working: true, live: true }]);
    await new Promise((r) => setTimeout(r, 0));
    useTerminalChatStore.getState().attach(useTerminalChatStore.getState().chats[0].id, "pty-9");
    expect(working()).toEqual([true]);
  });
});
