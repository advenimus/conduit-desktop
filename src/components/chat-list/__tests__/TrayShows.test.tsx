import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, Set<(e: { payload: unknown }) => void>>());
vi.mock("../../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn((channel: string, handler: (e: { payload: unknown }) => void) => {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel)!.add(handler);
    return () => listeners.get(channel)?.delete(handler);
  }),
}));
const shown = vi.hoisted(() => ({ showChat: vi.fn(), showNewChat: vi.fn() }));
vi.mock("../../../lib/showChat", async (original) => ({ ...(await original<typeof import("../../../lib/showChat")>()), ...shown }));

import TrayShows, { TRAY_SHOW_EVENT } from "../TrayShows";
import { useChatListStore } from "../../../stores/chatListStore";
import { useShellStore } from "../../../stores/shellStore";

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function poke() {
  act(() => listeners.get(TRAY_SHOW_EVENT)?.forEach((h) => h({ payload: null })));
  await settle();
}

beforeEach(() => {
  invoke.mockReset();
  listeners.clear();
  shown.showChat.mockReset();
  shown.showNewChat.mockReset();
  useChatListStore.setState({ view: "all" });
  useShellStore.setState({ chatsOpen: false, railView: "vaults" });
});

describe("what the window shows when the tray or a notification opens it", () => {
  it("opens the chat asked for before the window loaded", async () => {
    invoke.mockResolvedValueOnce({ kind: "chat", chatId: "c1" });
    render(<TrayShows />);
    await settle();
    expect(invoke).toHaveBeenCalledWith("tray_take_intent");
    expect(shown.showChat).toHaveBeenCalledWith("c1");
  });

  it("shows the chats pane on Needs you when told while open", async () => {
    invoke.mockResolvedValueOnce(null).mockResolvedValueOnce({ kind: "needs_you" });
    render(<TrayShows />);
    await settle();
    expect(useChatListStore.getState().view).toBe("all");
    await poke();
    expect(useChatListStore.getState().view).toBe("needs_you");
    expect([useShellStore.getState().chatsOpen, useShellStore.getState().railView]).toEqual([true, "chats"]);
  });

  it("starts a new chat", async () => {
    invoke.mockResolvedValueOnce({ kind: "new_chat" });
    render(<TrayShows />);
    await settle();
    expect(shown.showNewChat).toHaveBeenCalledTimes(1);
    expect(shown.showChat).not.toHaveBeenCalled();
  });

  it("does nothing when nothing was asked for", async () => {
    invoke.mockResolvedValueOnce(null);
    render(<TrayShows />);
    await settle();
    expect([shown.showChat.mock.calls.length, shown.showNewChat.mock.calls.length, useChatListStore.getState().view]).toEqual([0, 0, "all"]);
  });
});
