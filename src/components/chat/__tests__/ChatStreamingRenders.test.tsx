/** A streamed part draws again only the reply text it grows, not the markdown of every reply before it. */
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

/** Streams the parts slowly enough that each is drawn on its own. */
function stream(parts: string[]) {
  vi.useFakeTimers();
  for (const text of parts) {
    emit({ type: "text_delta", text });
    act(() => vi.advanceTimersByTime(40));
  }
}

afterEach(() => {
  vi.useRealTimers();
});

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
    stream(Array.from({ length: PARTS }, (_, i) => `part ${i} `));
    expect(screen.getByText(/part 19/)).toBeInTheDocument();
    // One parse per part, for the reply text it grew; none for the ten replies before it.
    expect(parsed.count).toBe(PARTS);
  });

  it("draws no earlier tool row again, nor one whose question waits", async () => {
    const drawn = { row: 0, question: 0 };
    const input = { get command() { drawn.row += 1; return "docker ps"; } };
    const detail = { type: "tool_call", tool: "terminal_execute", tool_class: "act", target: "nas-01", get summary() { drawn.question += 1; return "docker compose pull"; } };
    const question = { request_id: "q1", kind: "normal", choices: ["once", "deny"], vault: { id: "vault-a", name: "Personal" }, agent_name: "Claude", chat: { id: CHAT_ID, name: "Updates" }, mode: "ask_for_changes", detail, tool_call_id: "t-2" };
    const events: ChatEvent[] = [
      { type: "user_message", text: "Update the containers" },
      { type: "tool_call", id: "t-1", name: "terminal_execute", input },
      { type: "tool_result", id: "t-1", output: "ok", isError: false },
      { type: "tool_call", id: "t-2", name: "terminal_execute", input: {} },
      { type: "text_delta", text: "Meanwhile" },
    ];
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "approval_list_pending") return [];
      return channel === "chat_saved_latest" ? { status: "saved", damaged: 0, chat: { chatId: CHAT_ID, provider: "claude", events, skipped: 0, live: true, seq: events.length } } : undefined;
    });
    render(<ChatView />);
    expect(await screen.findByText("Meanwhile")).toBeInTheDocument();
    act(() => listeners.get("mcp:approval_request")!({ payload: question }));
    expect(screen.getByRole("group", { name: "Approval request" })).toBeInTheDocument();

    const before = { ...drawn };
    expect(before.row).toBeGreaterThan(0);
    expect(before.question).toBeGreaterThan(0);
    stream(Array.from({ length: PARTS }, (_, i) => ` ${i}`));
    expect(screen.getByText(/ 19$/)).toBeInTheDocument();
    expect(drawn).toEqual(before);
  });
});
