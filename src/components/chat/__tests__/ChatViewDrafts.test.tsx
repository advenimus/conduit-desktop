/** Unsent text stays with its chat as the user moves between chats, and drawing the message box changes nothing else in the window. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn(() => () => undefined),
}));

import ChatView from "../ChatView";
import { useChatStore } from "../../../stores/chatStore";

const initial = useChatStore.getState();
const saved = (chatId: string) => ({ chatId, provider: "claude", events: [{ type: "user_message", text: `Hello ${chatId}` }, { type: "turn_ended", outcome: "done" }], skipped: 0, live: true });

const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const open = (chatId: string) => act(() => useChatStore.getState().openChat(chatId));

async function showFirstChat() {
  render(<ChatView />);
  await screen.findAllByText("Hello chat-1");
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string, args?: { chatId: string }) => {
    if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: saved("chat-1") };
    if (channel === "chat_saved_read") return { chat: saved(args!.chatId) };
    return undefined;
  });
  useChatStore.setState(initial, true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("unsent text in the message box", () => {
  // React gives this warning once per file, so this test comes first.
  it("survives a switch to another chat and back, with nothing else changed while the box is drawn", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await showFirstChat();
    type("half a thought");
    await open("chat-2");
    expect(box().value).toBe("");
    await open("chat-1");
    expect(box().value).toBe("half a thought");
    expect(errors.mock.calls.map(([message]) => String(message)).filter((m) => m.includes("while rendering"))).toEqual([]);
  });

  it("keeps the last letters when the switch comes right after a key", async () => {
    await showFirstChat();
    type("half a though");
    await act(async () => {
      type("half a thought");
      await useChatStore.getState().openChat("chat-2");
    });
    expect(box().value).toBe("");
    await open("chat-1");
    expect(box().value).toBe("half a thought");
  });

  it("is gone once sent, also after a switch to another chat and back", async () => {
    await showFirstChat();
    type("Rotate the keys");
    await act(async () => {
      fireEvent.keyDown(box(), { key: "Enter" });
    });
    expect(invoke).toHaveBeenCalledWith("chat_send", { chatId: "chat-1", text: "Rotate the keys" });
    await open("chat-2");
    await open("chat-1");
    expect(box().value).toBe("");
  });

  it.each([
    ["starts", undefined],
    ["does not start", new Error("no network")],
  ])("stays in the box when typed while a new chat starts, also when that chat %s", async (_what, failure) => {
    let started = (_chat: { chatId: string }) => {};
    const reads = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (channel: string, args?: { chatId: string }) => {
      if (channel === "chat_start") return new Promise((resolve) => (started = resolve));
      if (channel === "chat_send" && failure) throw failure;
      return reads(channel, args);
    });
    await showFirstChat();
    act(() => useChatStore.setState({ chatId: null, transcript: initial.transcript, draft: 1 }));
    let sending: Promise<boolean> = Promise.resolve(false);
    act(() => void (sending = useChatStore.getState().send("Check the disks")));
    type("and the backups");
    await act(async () => {
      started({ chatId: "chat-9" });
      await sending;
    });
    expect(useChatStore.getState().chatId).toBe(failure ? null : "chat-9");
    expect(box().value).toBe("and the backups");
    expect(useChatStore.getState().composerDrafts).toEqual({ [failure ? "new" : "chat-9"]: "and the backups" });
  });

  it("is kept as well when it was put back in the box, not typed", async () => {
    await showFirstChat();
    act(() => useChatStore.getState().fillDraft("Check the backups"));
    await open("chat-2");
    await open("chat-1");
    expect(box().value).toBe("Check the backups");
  });
});
