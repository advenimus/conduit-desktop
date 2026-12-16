/** A streamed part draws again only the reply text it grows, not the markdown of every reply before it. */
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatEvent } from "../../../lib/chatEvents";

const invoke = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
const parsed = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn((channel: string, handler: (e: { payload: unknown }) => void) => {
    listeners.set(channel, handler);
    return () => listeners.delete(channel);
  }),
}));
// Counts each markdown parse: react-markdown parses its text on every render.
vi.mock("react-markdown", () => ({
  default: ({ children }: { children: string }) => {
    parsed.count += 1;
    return <p>{children}</p>;
  },
}));

import ChatView from "../ChatView";
import { useChatStore } from "../../../stores/chatStore";

const initial = useChatStore.getState();
const CHAT_ID = "0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10";
const EARLIER_REPLIES = 10;
const PARTS = 20;

function emit(event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId: CHAT_ID, event } }));
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  parsed.count = 0;
  invoke.mockReset();
  useChatStore.setState(initial, true);
});

describe("a reply streaming into a long chat", () => {
  it("parses only the growing text on each streamed part", async () => {
    const events: ChatEvent[] = [];
    for (let i = 0; i < EARLIER_REPLIES; i++) {
      events.push({ type: "user_message", text: `Question ${i}` }, { type: "text_delta", text: `Answer **${i}**` }, { type: "turn_ended", outcome: "done" });
    }
    events.push({ type: "user_message", text: "And the last one?" });
    invoke.mockImplementation(async (channel: string) =>
      channel === "chat_saved_latest" ? { status: "saved", damaged: 0, chat: { chatId: CHAT_ID, provider: "claude", events, skipped: 0, live: true, seq: events.length } } : undefined,
    );
    render(<ChatView />);
    expect(await screen.findByText("Answer **9**")).toBeInTheDocument();

    parsed.count = 0;
    for (let i = 0; i < PARTS; i++) emit({ type: "text_delta", text: `part ${i} ` });
    expect(screen.getByText(/part 19/)).toBeInTheDocument();
    // One parse per part, for the reply text it grew; none for the ten replies before it.
    expect(parsed.count).toBe(PARTS);
  });
});
