/** Streamed words reach the chat in groups, so a fast reply does not keep the window busy. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent, ChatEventEnvelope, ChatTranscript } from "../../lib/chatEvents";

const invoke = vi.hoisted(() => vi.fn());
const main = vi.hoisted(() => ({ send: (_e: { payload: unknown }): void => undefined }));
vi.mock("../../lib/electron", () => ({
  invoke,
  listen: vi.fn(),
  listenSync: vi.fn((_channel: string, handler: (e: { payload: unknown }) => void) => {
    main.send = handler;
    return () => (main.send = () => undefined);
  }),
}));

import { chatPaneOnScreen, listenForChatEvents, useChatStore } from "../chatStore";

const initial = useChatStore.getState();
const SHOWN = "chat-shown";
const TEN = ["One ", "two ", "three ", "four ", "five ", "six ", "seven ", "eight ", "nine ", "ten."];

let stop: () => void;

const send = (chatId: string, event: ChatEvent, seq?: number) => main.send({ payload: { chatId, event, seq } satisfies ChatEventEnvelope });
const say = (chatId: string, text: string, seq?: number) => send(chatId, { type: "text_delta", text }, seq);
const read = (transcript: ChatTranscript) =>
  transcript.messages.map((m) => (m.role === "agent" ? m.blocks.map((b) => (b.kind === "text" ? b.text : b.kind === "thinking" ? `(${b.text ?? ""})` : `[${b.kind}]`)).join("") : m.role === "user" ? m.text : m.role)).join(" | ");
const shown = () => read(useChatStore.getState().transcript);

beforeEach(() => {
  vi.useFakeTimers();
  invoke.mockReset();
  useChatStore.setState({ ...initial, chatId: SHOWN }, true);
  stop = listenForChatEvents();
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe("words of a streaming reply", () => {
  it("change the store once for a group, and read in order", () => {
    const changes = vi.fn();
    const unsubscribe = useChatStore.subscribe(changes);
    for (const word of TEN) say(SHOWN, word);
    vi.advanceTimersByTime(40);
    unsubscribe();
    expect(shown()).toBe("One two three four five six seven eight nine ten.");
    expect(changes).toHaveBeenCalledTimes(1);
  });

  it("groups the words of two replies that arrive in turn, each in its own chat", () => {
    useChatStore.setState({ parked: { "chat-b": { transcript: initial.transcript, pending: null, sendError: null } } });
    const changes = vi.fn();
    const unsubscribe = useChatStore.subscribe(changes);
    for (const word of TEN) {
      say(SHOWN, word);
      say("chat-b", word.toUpperCase());
    }
    vi.advanceTimersByTime(600);
    unsubscribe();
    expect(shown()).toBe("One two three four five six seven eight nine ten.");
    expect(read(useChatStore.getState().parked["chat-b"].transcript)).toBe("ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN.");
    expect(changes).toHaveBeenCalledTimes(2);
  });

  it("come before any other event of their chat, which shows at once", () => {
    say(SHOWN, "Looking ");
    say(SHOWN, "now.");
    send(SHOWN, { type: "tool_call", id: "t-1", name: "terminal_execute", input: {} });
    expect(shown()).toBe("Looking now.[tool]");
    say(SHOWN, "All ");
    say(SHOWN, "good.");
    vi.advanceTimersByTime(40);
    expect(shown()).toBe("Looking now.[tool]All good.");
  });

  it("keep their place between thinking and reply text", () => {
    send(SHOWN, { type: "thinking" });
    send(SHOWN, { type: "thinking_delta", text: "Which " });
    send(SHOWN, { type: "thinking_delta", text: "disk?" });
    say(SHOWN, "Disk ");
    say(SHOWN, "two.");
    send(SHOWN, { type: "thinking_delta", text: "Why?" });
    expect(shown()).toBe("()");
    vi.advanceTimersByTime(40);
    expect(shown()).toBe("(Which disk?)Disk two.(Why?)");
  });

  it("come out about 30 times a second, not later while more keep coming", () => {
    const changes = vi.fn();
    const unsubscribe = useChatStore.subscribe(changes);
    for (let ms = 0; ms < 1000; ms += 4) {
      say(SHOWN, ".");
      vi.advanceTimersByTime(4);
    }
    unsubscribe();
    expect(changes.mock.calls.length).toBeGreaterThan(20);
    expect(changes.mock.calls.length).toBeLessThanOrEqual(31);
  });

  it("wait their full time after an event sent the group before them on", () => {
    say(SHOWN, "Looking.");
    vi.advanceTimersByTime(30);
    send(SHOWN, { type: "tool_call", id: "t-1", name: "terminal_execute", input: {} });
    say(SHOWN, "Good.");
    vi.advanceTimersByTime(10);
    expect(shown()).toBe("Looking.[tool]");
    vi.advanceTimersByTime(30);
    expect(shown()).toBe("Looking.[tool]Good.");
  });

  it("are all there when the chat pane goes away", () => {
    say(SHOWN, "Almost ");
    say(SHOWN, "done.");
    stop();
    expect(shown()).toBe("Almost done.");
  });
});

describe("words of a chat nobody sees", () => {
  /** How often the store changes in a second of words, one every 4 ms. */
  const changesInASecond = (chatId: string) => {
    const changes = vi.fn();
    const unsubscribe = useChatStore.subscribe(changes);
    for (let ms = 0; ms < 1000; ms += 4) {
      say(chatId, ".");
      vi.advanceTimersByTime(4);
    }
    unsubscribe();
    return changes.mock.calls.length;
  };

  it("come out about twice a second while the pane is off screen", () => {
    chatPaneOnScreen(false);
    expect(changesInASecond(SHOWN)).toBeLessThanOrEqual(2);
    vi.advanceTimersByTime(500);
    expect(shown()).toBe(".".repeat(250));
  });

  it("come out about twice a second for a chat that runs while another shows", () => {
    useChatStore.setState({ parked: { "chat-b": { transcript: initial.transcript, pending: null, sendError: null } } });
    expect(changesInASecond("chat-b")).toBeLessThanOrEqual(2);
  });

  it("are up to date the moment the pane is back on screen", () => {
    chatPaneOnScreen(false);
    say(SHOWN, "While you ");
    say(SHOWN, "were away.");
    expect(shown()).toBe("");
    chatPaneOnScreen(true);
    expect(shown()).toBe("While you were away.");
  });

  it("come out at full pace again for a pane drawn anew after one that was off screen", () => {
    chatPaneOnScreen(false);
    stop();
    stop = listenForChatEvents();
    say(SHOWN, "Here.");
    vi.advanceTimersByTime(40);
    expect(shown()).toBe("Here.");
  });
});

describe("words held when the window changes what it shows", () => {
  const slot = (): { transcript: ChatTranscript; pending: null; sendError: null } => ({ transcript: initial.transcript, pending: null, sendError: null });
  const flushed = () => vi.advanceTimersByTimeAsync(0);

  it("show once each when a saved read lands between them", async () => {
    let answer!: (value: unknown) => void;
    invoke.mockImplementation((channel: string) => (channel === "chat_saved_read" ? new Promise((resolve) => (answer = resolve)) : Promise.resolve(undefined)));
    say("chat-b", "One ", 2);
    void useChatStore.getState().openChat("chat-b");
    say("chat-b", "two ", 3);
    say("chat-b", "three ", 4);
    answer({ chat: { chatId: "chat-b", provider: "claude", events: [{ type: "user_message", text: "Count" }, { type: "text_delta", text: "One two " }], skipped: 0, live: true, seq: 3 } });
    await flushed();
    say("chat-b", "four.", 5);
    vi.advanceTimersByTime(600);
    expect(shown()).toBe("Count | One two three four.");
  });

  it("show in the newest saved chat once each", async () => {
    let answer!: (value: unknown) => void;
    invoke.mockImplementation((channel: string) => (channel === "chat_saved_latest" ? new Promise((resolve) => (answer = resolve)) : Promise.resolve(undefined)));
    useChatStore.setState({ chatId: null });
    const loading = useChatStore.getState().loadSaved();
    await flushed();
    say("chat-b", "two ", 3);
    say("chat-b", "three ", 4);
    answer({ status: "saved", damaged: 0, chat: { chatId: "chat-b", provider: "claude", events: [{ type: "user_message", text: "Count" }, { type: "text_delta", text: "One two " }], skipped: 0, live: true, seq: 3 } });
    await loading;
    say("chat-b", "four.", 5);
    vi.advanceTimersByTime(600);
    expect(shown()).toBe("Count | One two three four.");
  });

  it("keep their order when a saved read starts while they wait", async () => {
    invoke.mockImplementation((channel: string) => (channel === "chat_saved_latest" ? new Promise(() => undefined) : Promise.resolve(undefined)));
    say(SHOWN, "One ");
    void useChatStore.getState().loadSaved();
    await flushed();
    say(SHOWN, "two.");
    expect(shown()).toBe("One two.");
  });

  it("are up to date in a chat that ran out of sight, the moment it is opened", () => {
    useChatStore.setState({ parked: { "chat-b": slot() } });
    say("chat-b", "Meanwhile ");
    say("chat-b", "done.");
    void useChatStore.getState().openChat("chat-b");
    expect(shown()).toBe("Meanwhile done.");
  });

  it.each([
    ["a new chat", () => useChatStore.getState().newChat()],
    ["another chat opened", () => useChatStore.getState().openChat("chat-b")],
    ["another chat deleted", () => useChatStore.getState().forget("chat-b")],
    ["the account named", () => useChatStore.getState().followAccount("user-1", false)],
    ["saved screenshots deleted", () => useChatStore.getState().dropScreenshots()],
  ])("are in their chat first: %s", (_what, change) => {
    useChatStore.setState({ parked: { "chat-b": slot() } });
    say(SHOWN, "Kept ");
    say(SHOWN, "whole.");
    void change();
    const state = useChatStore.getState();
    expect(read(state.chatId === SHOWN ? state.transcript : state.parked[SHOWN].transcript)).toBe("Kept whole.");
  });

  it("never reach the next account", () => {
    say(SHOWN, "A secret plan.");
    useChatStore.getState().followAccount("user-2", true);
    vi.advanceTimersByTime(600);
    expect(shown()).toBe("");
    expect(useChatStore.getState().parked).toEqual({});
  });
});
