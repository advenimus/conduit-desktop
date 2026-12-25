/** Continue on an ended chat waits while the chat continues, so a second click does not continue it again. */
import { act, fireEvent, render, screen } from "@testing-library/react";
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
import { useChatStore } from "../../../stores/chatStore";

const initial = useChatStore.getState();
const SAVED_ID = "0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10";

function savedChat(events: ChatEvent[]) {
  let continued!: () => void;
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: { chatId: SAVED_ID, provider: "codex", events, skipped: 0, live: false, seq: 0 } };
    if (channel === "chat_continue") await new Promise<void>((resolve) => (continued = resolve));
    return undefined;
  });
  return () =>
    act(async () => {
      listeners.get("chat:event")!({ payload: { chatId: SAVED_ID, event: { type: "continued" } } });
      continued();
    });
}

const continues = () => invoke.mock.calls.filter(([c]) => c === "chat_continue");

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  invoke.mockReset();
  useChatStore.setState(initial, true);
});

describe("Continue on an ended chat", () => {
  it("under the chat: waits once clicked, and a second click continues nothing more", async () => {
    const finish = savedChat([
      { type: "conversation", id: "thread-1", model: null },
      { type: "user_message", text: "Check the backups" },
      { type: "text_delta", text: "Checking." },
      { type: "turn_ended", outcome: "done" },
    ]);
    render(<ChatView />);
    const button = await screen.findByRole("button", { name: "Continue" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(continues()).toHaveLength(1);
    await finish();
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
  });

  it("on the closing error line: waits once clicked, and a second click continues nothing more", async () => {
    const finish = savedChat([
      { type: "conversation", id: "thread-1", model: null },
      { type: "user_message", text: "Check the backups" },
      { type: "ended", message: "Codex stopped." },
    ]);
    render(<ChatView />);
    const button = await screen.findByRole("button", { name: "Continue" });
    expect(button.closest("[data-cv-chat-note]")).not.toBeNull();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(continues()).toHaveLength(1);
    await finish();
  });
});
