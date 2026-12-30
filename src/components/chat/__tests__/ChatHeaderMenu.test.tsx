/** The "..." in a chat's header holds the list's actions for the chat. A chat keeps its provider, so there is no Continue in. */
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
import { useChatListStore } from "../../../stores/chatListStore";
import { useChatListUiStore } from "../../../stores/chatListUiStore";

const initial = useChatStore.getState();
const initialList = useChatListStore.getState();

function emit(chatId: string, event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId, event } }));
}

const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
const more = () => screen.getByRole("button", { name: "More" });

async function startedChat(finish = true) {
  render(<ChatView />);
  fireEvent.change(box(), { target: { value: "Check the backups" } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.objectContaining({ text: "Check the backups" })));
  emit("chat-1", { type: "user_message", text: "Check the backups" });
  if (finish) emit("chat-1", { type: "turn_ended", outcome: "done" });
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => (channel === "chat_start" ? { chatId: "chat-1" } : channel === "chat_list" ? { status: "saved", damaged: 0, chats: [] } : undefined));
  useChatStore.setState(initial, true);
  useChatListStore.setState(initialList, true);
  useChatListUiStore.setState({ dialog: null, showScheduled: false, showArchived: false });
});

describe("the chat header's More menu", () => {
  it("is off while the chat has not started", () => {
    render(<ChatView />);
    expect(more()).toBeDisabled();
    expect(more()).toHaveAttribute("title", "Send a message first");
  });

  it("lists Rename, Pin, Archive, then Delete, and no way to go on in the other provider", async () => {
    await startedChat();
    expect(more()).toBeEnabled();
    fireEvent.click(more());
    const menu = await screen.findByRole("menu", { name: "Chat actions" });
    expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Rename", "Pin", "Archive", "Delete"]);
    expect(menu.querySelector('[role="separator"]')?.nextElementSibling).toBe(screen.getByRole("menuitem", { name: "Delete" }));
  });

  it("pins and archives the chat through the list's own mark call", async () => {
    await startedChat();
    fireEvent.click(more());
    fireEvent.click(await screen.findByRole("menuitem", { name: "Pin" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_mark", { chatId: "chat-1", pinned: true }));
    fireEvent.click(more());
    fireEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_mark", { chatId: "chat-1", archived: true }));
  });

  it("offers Unpin and Unarchive for a chat the list holds pinned and archived", async () => {
    useChatListStore.setState({
      items: [{ chatId: "chat-1", provider: "claude", title: "Backups", createdAt: 1, updatedAt: 2, pinned: true, archived: true, live: true, running: false, paused: false }],
    });
    await startedChat();
    fireEvent.click(more());
    expect(await screen.findByRole("menuitem", { name: "Unpin" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Unarchive" })).toBeInTheDocument();
  });

  it("opens the rename dialog, and the list's delete dialog", async () => {
    await startedChat();
    fireEvent.click(more());
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    expect(await screen.findByRole("dialog", { name: "Rename chat" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(more());
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(useChatListUiStore.getState().dialog).toMatchObject({ kind: "delete", entry: { id: "chat-1" } });
  });

  it("has no Continue in button in the header either", async () => {
    await startedChat();
    expect(screen.queryByRole("button", { name: /Continue in/ })).toBeNull();
  });

  it("opens from the keyboard onto its first item and closes on Escape", async () => {
    await startedChat();
    more().focus();
    fireEvent.click(more());
    const first = await screen.findByRole("menuitem", { name: "Rename" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });
});

describe("a rename left open when another chat is shown", () => {
  it("closes rather than rename the chat now shown", async () => {
    await startedChat();
    fireEvent.click(more());
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));
    expect(await screen.findByRole("dialog", { name: "Rename chat" })).toBeInTheDocument();
    invoke.mockImplementation(async (channel: string) =>
      channel === "chat_saved_read" ? { chat: { chatId: "chat-2", provider: "claude", events: [], skipped: 0, live: true } } : undefined,
    );

    await act(async () => useChatStore.getState().openChat("chat-2"));

    expect(useChatStore.getState().chatId).toBe("chat-2");
    expect(screen.queryByRole("dialog", { name: "Rename chat" })).toBeNull();
  });
});
