import { describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async () => ({ status: "saved", damaged: 0, chats: [] })));
const listeners = vi.hoisted(() => new Map<string, () => void>());
vi.mock("../../lib/electron", () => ({
  invoke,
  listenSync: vi.fn((channel: string, handler: () => void) => {
    listeners.set(channel, handler);
    return () => listeners.delete(channel);
  }),
}));

import { listenForChatListChanges } from "../chatListStore";
import { CHAT_LIST_CHANGED_EVENT } from "../../../electron/services/chats/chat-list-event";

describe("the chat list when it changes outside the window", () => {
  it("lists the chats again when a paired phone named, pinned or archived one, until it stops listening", async () => {
    const stop = listenForChatListChanges();
    listeners.get(CHAT_LIST_CHANGED_EVENT)!();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_list"));
    stop();
    expect(listeners.has(CHAT_LIST_CHANGED_EVENT)).toBe(false);
  });
});
