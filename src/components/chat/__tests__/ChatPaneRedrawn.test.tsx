/** The chat pane drawn again (a split, Lock all while split) keeps the chat it showed, its running reply and the typed draft. */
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
import { useChatStore } from "../../../stores/chatStore";

const initial = useChatStore.getState();
const SAVED_ID = "0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10";
const SAVED = {
  status: "saved",
  damaged: 0,
  chat: { chatId: SAVED_ID, provider: "claude", events: [{ type: "user_message", text: "Rotate the keys" }, { type: "turn_ended", outcome: "done" }], skipped: 0, live: false, seq: 0 },
};

function emit(chatId: string, event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId, event } }));
}

function receive(chatId: string, event: ChatEvent) {
  act(() => useChatStore.getState().receive({ chatId, event }));
}

function box(): HTMLTextAreaElement {
  return screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_saved_latest") return SAVED;
    return channel === "chat_start" ? { chatId: "chat-1" } : undefined;
  });
  useChatStore.setState(initial, true);
});

describe("the chat pane drawn again", () => {
  it("keeps the running chat it showed, following its reply, and the text typed in the box", async () => {
    const first = render(<ChatView />);
    expect(await inTranscript("Rotate the keys")).toBeInTheDocument();
    await act(() => useChatStore.getState().newChat());
    fireEvent.change(box(), { target: { value: "Check the backups" } });
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "Check the backups" }));
    emit("chat-1", { type: "user_message", text: "Check the backups" });
    emit("chat-1", { type: "text_delta", text: "Looking at " });
    fireEvent.change(box(), { target: { value: "and the logs" } });

    // A split puts the pane under a new parent, so React draws the chat view anew.
    first.unmount();
    render(<ChatView />);
    await act(async () => {});
    emit("chat-1", { type: "text_delta", text: "the NAS." });

    expect(useChatStore.getState().chatId).toBe("chat-1");
    expect(await inTranscript("Looking at the NAS.")).toBeInTheDocument();
    expect(box().value).toBe("and the logs");
    expect(invoke.mock.calls.filter(([c]) => c === "chat_saved_latest")).toHaveLength(1);
  });

  it("parks the running chat it showed when an account's newest saved chat is shown in its place", async () => {
    await act(() => useChatStore.getState().send("Check the backups"));
    receive("chat-1", { type: "user_message", text: "Check the backups" });
    await act(() => useChatStore.getState().loadSaved());
    expect(useChatStore.getState().chatId).toBe(SAVED_ID);
    receive("chat-1", { type: "text_delta", text: "All four passed." });
    const parked = useChatStore.getState().parked["chat-1"]?.transcript.messages ?? [];
    expect(parked[parked.length - 1]).toMatchObject({ role: "agent", blocks: [{ kind: "text", text: "All four passed." }] });
    await act(() => useChatStore.getState().openChat("chat-1"));
    expect(useChatStore.getState().transcript.running).toBe(true);
    expect(invoke.mock.calls.filter(([c]) => c === "chat_saved_read")).toHaveLength(0);
  });
  it("asks for the newest saved chat again when the Chat tab shows again after the load failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let fail = true;
    invoke.mockImplementation(async (channel: string) => {
      if (channel !== "chat_saved_latest") return undefined;
      if (fail) throw new Error("The saved chats could not be listed.");
      return SAVED;
    });
    const { rerender } = render(<ChatView visible />);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_saved_latest"));
    await act(async () => {});
    expect(useChatStore.getState().chatId).toBeNull();
    fail = false;
    rerender(<ChatView visible={false} />);
    rerender(<ChatView visible />);
    expect(await inTranscript("Rotate the keys")).toBeInTheDocument();
    expect(invoke.mock.calls.filter(([c]) => c === "chat_saved_latest")).toHaveLength(2);
  });
});
