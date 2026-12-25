/** A chat running here that the window does not hold is opened from its saved read plus the events newer than it. */
import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent, ChatEventEnvelope } from "../../lib/chatEvents";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../lib/electron", () => ({ invoke, listen: vi.fn(), listenSync: vi.fn() }));

import { useChatStore, type LatestSavedChat } from "../chatStore";

const initial = useChatStore.getState();
const RUNNING = "0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10";

type Read = NonNullable<LatestSavedChat["chat"]>;

const emit = (envelope: ChatEventEnvelope) => act(() => useChatStore.getState().receive(envelope));
const words = (messages: ReturnType<typeof useChatStore.getState>["transcript"]["messages"]) =>
  messages.map((m) => (m.role === "agent" ? m.blocks.map((b) => (b.kind === "text" ? b.text : b.kind === "tool" ? `[${b.name}:${b.status}]` : b.kind)).join("") : m.role === "user" ? m.text : m.role));

/** Answers the next saved read when the test says so. */
function readOnCue(channel: "chat_saved_read" | "chat_saved_latest") {
  let answer!: (value: unknown) => void;
  invoke.mockImplementation((c: string) => {
    if (c === channel) return new Promise((resolve) => (answer = resolve));
    return Promise.resolve(undefined);
  });
  return (value: unknown) => act(async () => answer(value));
}

// The chat as main numbers its events: 1 the message, 2-3 streamed text, 4 a tool call, 5 its result, 6-7 more text.
const events: (ChatEventEnvelope & { event: ChatEvent })[] = [
  { chatId: RUNNING, seq: 1, event: { type: "user_message", text: "check the backups" } },
  { chatId: RUNNING, seq: 2, event: { type: "text_delta", text: "Checking " } },
  { chatId: RUNNING, seq: 3, event: { type: "text_delta", text: "the NAS." } },
  { chatId: RUNNING, seq: 4, event: { type: "tool_call", id: "t1", name: "terminal_execute", input: {} } },
  { chatId: RUNNING, seq: 5, event: { type: "tool_result", id: "t1", output: "ok", isError: false } },
  { chatId: RUNNING, seq: 6, event: { type: "text_delta", text: "All four " } },
  { chatId: RUNNING, seq: 7, event: { type: "text_delta", text: "passed." } },
];

/** What main's read holds up to `seq`: saved events, with the text still streaming put whole at the end. */
function readUpTo(seq: number): Read {
  const saved: ChatEvent[] = [];
  for (const { event } of events.slice(0, seq)) {
    const last = saved[saved.length - 1];
    if (event.type === "text_delta" && last?.type === "text_delta") saved[saved.length - 1] = { type: "text_delta", text: last.text + event.text };
    else saved.push(event);
  }
  return { chatId: RUNNING, provider: "claude", events: saved, skipped: 0, live: true, seq };
}

beforeEach(() => {
  invoke.mockReset();
  useChatStore.setState(initial, true);
});

describe("opening a chat that runs here but is not held", () => {
  it("shows the reply whole: the read up to its event, then the events newer than it, once each", async () => {
    const answer = readOnCue("chat_saved_read");
    const opening = useChatStore.getState().openChat(RUNNING);
    // Events main sent before and after it took the read, both arriving while the read is on its way.
    for (const envelope of events.slice(1, 6)) emit(envelope);
    await answer({ chat: readUpTo(3) });
    await act(() => opening);
    emit(events[6]);
    const shown = useChatStore.getState();
    expect(shown.chatId).toBe(RUNNING);
    expect(words(shown.transcript.messages)).toEqual(["check the backups", "Checking the NAS.[terminal_execute:done]All four passed."]);
    expect(shown.transcript.running).toBe(true);
  });

  it("keeps a chat it was reading, still running, whole out of sight when the pane moves on", async () => {
    const answer = readOnCue("chat_saved_read");
    const opening = useChatStore.getState().openChat(RUNNING);
    emit(events[3]);
    await act(() => useChatStore.getState().newChat());
    emit(events[4]);
    await answer({ chat: readUpTo(3) });
    await act(() => opening);
    emit(events[5]);
    emit(events[6]);
    expect(useChatStore.getState().chatId).toBeNull();
    const parked = useChatStore.getState().parked[RUNNING];
    expect(words(parked.transcript.messages)).toEqual(["check the backups", "Checking the NAS.[terminal_execute:done]All four passed."]);
    await act(() => useChatStore.getState().openChat(RUNNING));
    expect(words(useChatStore.getState().transcript.messages)).toEqual(["check the backups", "Checking the NAS.[terminal_execute:done]All four passed."]);
    expect(invoke.mock.calls.filter(([c]) => c === "chat_saved_read")).toHaveLength(1);
  });

  it("shows the newest chat, running here, with the events that came while it was read", async () => {
    invoke.mockImplementation(async () => undefined);
    const answer = readOnCue("chat_saved_latest");
    const loading = useChatStore.getState().loadSaved();
    await act(async () => {});
    for (const envelope of events.slice(2, 5)) emit(envelope);
    await answer({ status: "saved", damaged: 0, chat: readUpTo(3) });
    await act(() => loading);
    emit(events[5]);
    emit(events[6]);
    expect(useChatStore.getState().chatId).toBe(RUNNING);
    expect(words(useChatStore.getState().transcript.messages)).toEqual(["check the backups", "Checking the NAS.[terminal_execute:done]All four passed."]);
  });
  it("shows the screenshots of a chat read while saved screenshots were deleted as removed", async () => {
    const answer = readOnCue("chat_saved_read");
    const opening = useChatStore.getState().openChat(RUNNING);
    act(() => useChatStore.getState().dropScreenshots());
    const read = readUpTo(4);
    await answer({ chat: { ...read, events: [...read.events, { type: "tool_result", id: "t1", output: "", isError: false, images: [{ kind: "image", mediaType: "image/png", data: "AAAA" }] }], seq: 5 } });
    await act(() => opening);
    const agent = useChatStore.getState().transcript.messages[1];
    expect(agent.role === "agent" && agent.blocks.find((b) => b.kind === "tool")).toMatchObject({ images: [{ kind: "removed", reason: "gone" }] });
  });
});

describe("opening a chat that ended and was continued", () => {
  const lock: ChatEvent = { type: "paused", reason: "vault_locked", vault: { id: "v1", name: "Work", kind: "personal", path: null }, cause: "locked", closed: [] };
  const cutOffBy = (end: ChatEvent): Read => {
    const { events: before } = readUpTo(4);
    return { ...readUpTo(4), events: [{ type: "conversation", id: "s1", model: null }, ...before, end], seq: 6 };
  };

  async function open(chat: Read, meanwhile: ChatEventEnvelope[] = []) {
    const answer = readOnCue("chat_saved_read");
    const opening = useChatStore.getState().openChat(RUNNING);
    meanwhile.forEach(emit);
    await answer({ chat });
    await act(() => opening);
    return useChatStore.getState();
  }

  it.each([
    ["an end", { type: "ended" } as ChatEvent],
    ["a vault lock", lock],
  ])("takes messages when it runs here again after %s, the call it cut off still cut off", async (_what, end) => {
    const shown = await open(cutOffBy(end));
    expect(shown.transcript).toMatchObject({ ended: false, running: false });
    expect(shown.paused).toBeNull();
    expect(words(shown.transcript.messages)[1]).toBe("Checking the NAS.[terminal_execute:cut_off]");
  });

  it("takes messages after the window loads again", async () => {
    invoke.mockImplementation(async () => undefined);
    const answer = readOnCue("chat_saved_latest");
    const loading = useChatStore.getState().loadSaved();
    await act(async () => {});
    await answer({ status: "saved", damaged: 0, chat: cutOffBy({ type: "ended" }) });
    await act(() => loading);
    expect(useChatStore.getState()).toMatchObject({ chatId: RUNNING, transcript: { ended: false } });
  });

  it("is still ended when it does not run here", async () => {
    expect((await open({ ...cutOffBy({ type: "ended" }), live: false })).transcript.ended).toBe(true);
  });

  it("is ended when it ends again after the read was taken and before the read arrives", async () => {
    const shown = await open(cutOffBy({ type: "ended" }), [{ chatId: RUNNING, seq: 7, event: { type: "ended" } }]);
    expect(shown.transcript.ended).toBe(true);
  });

  it("opens when the phone continues it while it is read, whatever ended it just before", async () => {
    const read = { ...cutOffBy({ type: "ended" }), events: cutOffBy({ type: "ended" }).events.slice(0, -1), seq: 5 };
    const shown = await open(read, [
      { chatId: RUNNING, seq: 6, event: lock },
      { chatId: RUNNING, seq: 7, event: { type: "continued" } },
    ]);
    expect(shown.transcript.ended).toBe(false);
    expect(shown.paused).toBeNull();
  });

  it("opens out of sight, so it takes messages when it is shown again, with no new read", async () => {
    await open(readUpTo(5));
    await act(() => useChatStore.getState().newChat());
    emit({ chatId: RUNNING, seq: 6, event: { type: "ended" } });
    emit({ chatId: RUNNING, seq: 7, event: { type: "continued" } });
    invoke.mockClear();
    await act(() => useChatStore.getState().openChat(RUNNING));
    expect(useChatStore.getState().transcript.ended).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("changes nothing but the chat list for a chat the window does not hold", () => {
    const before = useChatStore.getState();
    emit({ chatId: RUNNING, seq: 7, event: { type: "continued" } });
    const after = useChatStore.getState();
    expect([after.chatId, after.transcript, after.parked]).toEqual([before.chatId, before.transcript, before.parked]);
    expect(after.activity).toBe(before.activity + 1);
  });
});
