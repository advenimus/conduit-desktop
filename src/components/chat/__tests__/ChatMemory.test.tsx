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

const startNewVault = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../../lib/newVaultFlow", () => ({ startNewVault }));

import ChatView from "../ChatView";
import { useChatStore } from "../../../stores/chatStore";

const initial = useChatStore.getState();
const VAULT = { id: "lin-1", name: "Personal" };

function emit(event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId: "chat-1", event } }));
}

beforeEach(() => {
  startNewVault.mockClear();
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

  it('says a team memory is waiting for review, with Keep and Undo, and keeps it', async () => {
    await startChat();
    emit({ type: "user_message", text: "remember that" });
    emit({ type: "memory_changed", id: "note-5", change: { action: "saved", vault: { id: "t1", name: "Acme Ops" }, memory_id: "m5", text: "Restart servers after 6 pm", at: "2026-12-12T10:00:00.000Z", waiting: true } });
    const note = transcript().querySelector("[data-cv-chat-memory='saved']")!;
    expect(note.textContent).toContain("Waiting for review");
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("memory_keep_note", { chatId: "chat-1", noteId: "note-5" }));
    emit({ type: "memory_kept", id: "note-5" });

    expect(screen.queryByRole("button", { name: "Keep" })).toBeNull();
    expect(note.textContent).not.toContain("Waiting for review");
    expect(note.textContent).toContain("Kept");
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("offers no Keep on a note that does not wait, and none once it is undone", async () => {
    await startChat();
    emit({ type: "user_message", text: "remember that" });
    emit({ type: "memory_changed", id: "note-6", change: { action: "saved", vault: VAULT, memory_id: "m6", text: "I like short answers", at: "2026-12-12T10:00:00.000Z" } });
    emit({ type: "memory_changed", id: "note-7", change: { action: "edited", vault: { id: "t1", name: "Acme Ops" }, memory_id: "m7", text: "After 8 pm", before: "After 6 pm", at: "2026-12-12T10:00:00.000Z", waiting: true } });
    expect(screen.getAllByRole("button", { name: "Keep" })).toHaveLength(1);

    emit({ type: "memory_undone", id: "note-7" });
    expect(screen.queryByRole("button", { name: "Keep" })).toBeNull();
    expect(transcript().querySelector("[data-cv-chat-memory='edited']")!.textContent).not.toContain("Waiting for review");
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

  it('shows how many memories the load cap left out, only when some were', async () => {
    await startChat("hi");
    emit({ type: "memories_loaded", count: 13, locked: 0, unreadable: 0, leftOut: 4 });
    emit({ type: "user_message", text: "hi" });
    const line = transcript().querySelector("[data-cv-chat-memories]")!;
    expect(line.textContent).toContain("13 memories loaded");
    expect(line.textContent).toContain("4 more memories weren't loaded.");
  });

  it('shows one "Memories tidied" note that lists what was merged and dropped, with one Undo', async () => {
    await startChat("tidy my memories");
    emit({ type: "user_message", text: "tidy my memories" });
    const merged = { action: "forgotten", vault: VAULT, memory_id: "m2", text: "My shell is zsh", about: "you", author: { kind: "agent", name: "Claude" } } as const;
    const dropped = { action: "forgotten", vault: VAULT, memory_id: "m3", text: "I use Windows", about: "you", author: { kind: "agent", name: "Claude" } } as const;
    emit({
      type: "memory_changed",
      id: "note-3",
      change: {
        action: "tidied",
        merged: [{ vault: VAULT, memory_id: "m1", text: "I use zsh", edit: { action: "edited", vault: VAULT, memory_id: "m1", text: "I use zsh", at: "2026-12-12T10:00:00.000Z", before: "zsh is my shell" }, absorbed: [merged] }],
        dropped: [dropped],
      },
    });
    const note = transcript().querySelector("[data-cv-chat-memory='tidied']")!;
    expect(note.textContent).toContain("Memories tidied");
    expect(note.textContent).toContain("Personal");
    const mergedRow = note.querySelector("[data-cv-memory-merged]")!;
    expect(mergedRow.textContent).toContain("Merged");
    expect(mergedRow.textContent).toContain("My shell is zsh");
    expect(mergedRow.textContent).toContain("I use zsh");
    const droppedRow = note.querySelector("[data-cv-memory-dropped]")!;
    expect(droppedRow.textContent).toContain("Dropped");
    expect(droppedRow.textContent).toContain("I use Windows");

    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("memory_undo", { chatId: "chat-1", noteId: "note-3" }));
    emit({ type: "memory_undone", id: "note-3" });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(transcript().querySelector("[data-cv-chat-memory='tidied']")!.textContent).toContain("Undone");
  });

  it('says so when a tidy only dropped memories, or only merged', async () => {
    await startChat("tidy");
    emit({ type: "user_message", text: "tidy" });
    const gone = { action: "forgotten", vault: VAULT, memory_id: "m3", text: "I use Windows", about: "you", author: { kind: "agent", name: "Claude" } } as const;
    emit({ type: "memory_changed", id: "note-4", change: { action: "tidied", merged: [], dropped: [gone] } });
    const note = transcript().querySelector("[data-cv-chat-memory='tidied']")!;
    expect(note.querySelector("[data-cv-memory-merged]")).toBeNull();
    expect(note.querySelectorAll("[data-cv-memory-dropped]")).toHaveLength(1);
  });
});

describe("the offer to keep memories about you in a personal vault", () => {
  const offerCard = (state: string) => transcript().querySelector(`[data-cv-chat-memory-offer='${state}']`);

  it("shows a card in the chat with Create and Not now", async () => {
    await startChat();
    emit({ type: "user_message", text: "remember that I like short answers" });
    emit({ type: "memory_home_offered", id: "offer-1" });

    const card = offerCard("open")!;
    expect(card.textContent).toContain("Keep memories about you in a small personal vault?");
    expect(screen.getByRole("button", { name: "Create" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not now" })).toBeTruthy();
  });

  it("opens the new vault flow named My memories when Create is clicked, and tells the app which card asked", async () => {
    await startChat();
    emit({ type: "memory_home_offered", id: "offer-1" });

    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    expect(startNewVault).toHaveBeenCalledWith({ name: "My memories", memoryOffer: { chatId: "chat-1", offerId: "offer-1" } });
  });

  it("stops asking for the rest of the chat when Not now is clicked", async () => {
    await startChat();
    emit({ type: "memory_home_offered", id: "offer-1" });

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("memory_offer_decline", { chatId: "chat-1", offerId: "offer-1" }));
    emit({ type: "memory_home_answered", id: "offer-1", answer: "declined" });

    expect(screen.queryByRole("button", { name: "Create" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
    expect(offerCard("declined")!.textContent).toContain("No memories about you in this chat");
  });

  it("says the vault was made once it is the home", async () => {
    await startChat();
    emit({ type: "memory_home_offered", id: "offer-1" });
    emit({ type: "memory_home_answered", id: "offer-1", answer: "created" });

    expect(screen.queryByRole("button", { name: "Create" })).toBeNull();
    expect(offerCard("created")!.textContent).toContain("My memories");
  });

  it("shows a toast and keeps the card when Not now fails", async () => {
    await startChat();
    emit({ type: "memory_home_offered", id: "offer-1" });
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "memory_offer_decline") throw new Error("That offer is not in this chat any more.");
      return undefined;
    });

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledWith("memory_offer_decline", expect.anything()));
    expect(offerCard("open")).not.toBeNull();
  });
});
