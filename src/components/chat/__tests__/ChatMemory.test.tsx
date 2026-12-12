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
import { useChatStore } from "../../../stores/chatStore";

const initial = useChatStore.getState();
const VAULT = { id: "lin-1", name: "Personal" };

function emit(event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId: "chat-1", event } }));
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: null };
    return channel === "chat_start" ? { chatId: "chat-1" } : undefined;
  });
  useChatStore.setState(initial, true);
});

async function startChat(text = "remember that I like short answers") {
  render(<ChatView />);
  const box = screen.getByRole("textbox", { name: "Message" });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
}

const transcript = () => document.querySelector("[data-cv-chat-transcript]")!;

describe("memory in a chat", () => {
  it('shows "1 memory loaded" above the first message', async () => {
    await startChat("hi");
    emit({ type: "memories_loaded", count: 1, locked: 2, unreadable: 0 });
    emit({ type: "user_message", text: "hi" });
    const line = transcript().querySelector("[data-cv-chat-memories]")!;
    expect(line.textContent).toContain("1 memory loaded");
    expect(line.textContent).toContain("Memories from 2 locked vaults aren't loaded.");
    const user = transcript().querySelector("[data-cv-chat-user]")!;
    expect(line.compareDocumentPosition(user) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows a "Memory saved" note with the text, the vault and Undo, and undoes it', async () => {
    await startChat();
    emit({ type: "user_message", text: "remember that I like short answers" });
    emit({ type: "memory_changed", id: "note-1", change: { action: "saved", vault: VAULT, memory_id: "m1", text: "I like short answers", at: "2026-12-12T10:00:00.000Z" } });
    const note = transcript().querySelector("[data-cv-chat-memory='saved']")!;
    expect(note.textContent).toContain("Memory saved");
    expect(note.textContent).toContain("I like short answers");
    expect(note.textContent).toContain("Personal");

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("memory_undo", { chatId: "chat-1", noteId: "note-1" }));
    emit({ type: "memory_undone", id: "note-1" });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(transcript().querySelector("[data-cv-chat-memory='saved']")!.textContent).toContain("Undone");
  });

  it('shows a "Memory forgotten" note with the text, the vault and Undo', async () => {
    await startChat("forget that");
    emit({ type: "user_message", text: "forget that" });
    emit({
      type: "memory_changed",
      id: "note-2",
      change: { action: "forgotten", vault: VAULT, memory_id: "m1", text: "I like short answers", about: "you", author: { kind: "agent", name: "Claude" } },
    });
    const note = transcript().querySelector("[data-cv-chat-memory='forgotten']")!;
    expect(note.textContent).toContain("Memory forgotten");
    expect(note.textContent).toContain("I like short answers");
    expect(note.textContent).toContain("Personal");
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });
});
