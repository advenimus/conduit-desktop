/** Messages sent while a reply runs wait in a list over the message box, and the reply goes on. */
import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveChatEvent, WaitingList, WaitingMessage } from "../../../lib/chatEvents";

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
import { useRunningHere } from "../../../stores/chatsRunning";
import { useWaitingStore } from "../../../stores/waitingStore";
import { openMessageMenu } from "./messageMenu";
import { toast } from "../../common/Toast";

const initial = useChatStore.getState();
const EMPTY: WaitingList = { held: false, messages: [] };

/** What the main process answers, by channel; a function is called with the arguments. */
let answers: Record<string, unknown>;

const emit = (event: LiveChatEvent, chatId = "chat-1") => act(() => listeners.get("chat:event")!({ payload: { chatId, event } }));
const push = (list: WaitingList, chatId = "chat-1") => act(() => listeners.get("chat:queue")!({ payload: { chatId, ...list } }));
const waits = (text: string, state: WaitingMessage["state"] = "waiting"): WaitingMessage => ({ id: `id of ${text}`, text, state });
const waiting = (...texts: string[]): WaitingList => ({ held: false, midReply: true, messages: texts.map((t) => waits(t)) });

const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const press = (key: string, more: object = {}) => act(async () => void fireEvent.keyDown(box(), { key, ...more }));
const button = (name: string, inside: HTMLElement = document.body) => within(inside).getByRole("button", { name });
const rows = () => within(screen.getByRole("list", { name: "Waiting messages" })).getAllByRole("listitem");
const row = (text: string) => rows().find((r) => r.textContent!.includes(text))!;
const noList = () => expect(screen.queryByRole("list", { name: "Waiting messages" })).toBeNull();
const click = (el: HTMLElement) => act(async () => void fireEvent.click(el));
const calls = (channel: string) => invoke.mock.calls.filter(([c]) => c === channel).map(([, args]) => args);

const saved = (chatId: string, live = true) => ({
  chatId,
  provider: "claude",
  events: [{ type: "conversation", id: "session-1", model: null }, { type: "user_message", text: `Hello ${chatId}`, id: "m-1" }, { type: "turn_ended", outcome: "done" }],
  skipped: 0,
  live,
  seq: 3,
});

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  answers = {
    chat_saved_latest: { status: "saved", damaged: 0, chat: saved("chat-1") },
    chat_saved_read: ({ chatId }: { chatId: string }) => ({ chat: saved(chatId) }),
    chat_queue_list: EMPTY,
    chat_send: { outcome: "waiting" },
    chat_send_now: { outcome: "waiting" },
  };
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string, args: unknown) => {
    const answer = answers[channel];
    return typeof answer === "function" ? answer(args) : answer;
  });
  useChatStore.setState(initial, true);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function open() {
  render(<ChatView />);
  await screen.findAllByText("Hello chat-1");
}

/** The chat open, with a reply running. */
async function replying() {
  await open();
  emit({ type: "user_message", text: "Why is the shop slow?", id: "m-2" });
}

describe("a message sent while a reply runs", () => {
  it("goes to the list, clears the box and leaves the reply running", async () => {
    answers.chat_send = ({ text }: { text: string }) => {
      push(waiting(text));
      return { outcome: "waiting" };
    };
    await replying();
    type("No restarts before 22:00");
    await press("Enter");
    expect(calls("chat_send")).toEqual([{ chatId: "chat-1", text: "No restarts before 22:00" }]);
    expect(box().value).toBe("");
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent("No restarts before 22:00");
    expect(button("Stop")).toBeEnabled();
    expect(calls("chat_interrupt")).toEqual([]);
  });

  it("is sent with the button beside Stop, which is there once there is text", async () => {
    await replying();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    type("No restarts");
    const [send, stop] = within(button("Stop").parentElement!).getAllByRole("button");
    expect(send).toHaveAccessibleName("Send");
    expect(stop).toHaveAccessibleName("Stop");
    expect(send.title).toBe("Send (Ctrl+Enter stops the reply and sends it now)");
    await click(send);
    expect(calls("chat_send")).toEqual([{ chatId: "chat-1", text: "No restarts" }]);
    expect(box()).toHaveFocus();
  });

  it("stays in the box when it is refused, ahead of newer typing, with the reason", async () => {
    let refuse = (_err: Error) => {};
    answers.chat_send = () => new Promise((_resolve, reject) => (refuse = reject));
    await replying();
    type("The 21st");
    await press("Enter");
    type("more");
    await act(async () => refuse(new Error("20 messages are already waiting in this chat.")));
    expect(box().value).toBe("The 21st\n\nmore");
    expect(screen.getByRole("alert")).toHaveTextContent("20 messages are already waiting in this chat.");
  });

  it("does not go when a click meant for Stop lands just after the reply ended", async () => {
    await replying();
    type("Not yet");
    vi.useFakeTimers({ toFake: ["performance"] });
    emit({ type: "turn_ended", outcome: "done" });
    vi.advanceTimersByTime(300);
    await click(button("Send"));
    expect(calls("chat_send")).toEqual([]);
    expect(box().value).toBe("Not yet");
    vi.advanceTimersByTime(700);
    await click(button("Send"));
    expect(calls("chat_send")).toEqual([{ chatId: "chat-1", text: "Not yet" }]);
  });

  it("goes at once when it was typed after the reply ended, as that click is no late Stop", async () => {
    await replying();
    emit({ type: "turn_ended", outcome: "done" });
    type("Thanks");
    await click(button("Send"));
    expect(calls("chat_send")).toEqual([{ chatId: "chat-1", text: "Thanks" }]);
  });

  it("cannot follow the first message of a new chat before the chat has its id", async () => {
    let started = (_chat: { chatId: string }) => {};
    answers.chat_start = () => new Promise((resolve) => (started = resolve));
    await open();
    await act(() => useChatStore.getState().newChat());
    type("First");
    await press("Enter");
    type("Second");
    await press("Enter");
    expect(calls("chat_send")).toEqual([]);
    expect(box().value).toBe("Second");
    await act(async () => started({ chatId: "chat-9" }));
    await press("Enter");
    expect(calls("chat_send")).toEqual([{ chatId: "chat-9", text: "First" }, { chatId: "chat-9", text: "Second" }]);
  });

  it("leaves the message before it on screen while that one is still on its way", async () => {
    answers.chat_send = ({ text }: { text: string }) => (text === "First" ? new Promise(() => {}) : { outcome: "waiting" });
    await open();
    type("First");
    await press("Enter");
    type("Second");
    await press("Enter");
    const said = [...document.querySelectorAll("[data-cv-chat-user]")].map((el) => el.textContent);
    expect(said).toEqual(["Hello chat-1", "First"]);
  });

  it("goes back in the box with the first message when the new chat does not start", async () => {
    let refuse = (_err: Error) => {};
    answers.chat_start = { chatId: "chat-9" };
    answers.chat_send = ({ text }: { text: string }) => (text === "First" ? new Promise((_resolve, reject) => (refuse = reject)) : { outcome: "waiting" });
    await open();
    await act(() => useChatStore.getState().newChat());
    type("First");
    await press("Enter");
    type("Second");
    await press("Enter");
    push(waiting("Second"), "chat-9");
    type("Third");
    await act(async () => refuse(new Error("Claude Code is not installed.")));
    expect(box().value).toBe("First\n\nSecond\n\nThird");
    expect(calls("chat_queue_remove")).toEqual([{ chatId: "chat-9", id: "id of Second" }]);
    noList();
  });
});

describe("a message that did not go", () => {
  /** A new chat whose first message is still starting, with the call that settles it. */
  async function starting(first: string) {
    let settle = { stopped: () => {}, refuse: (_err: Error) => {} };
    answers.chat_start = { chatId: "chat-9" };
    answers.chat_send = () => new Promise((resolve, reject) => (settle = { stopped: () => resolve({ outcome: "stopped" }), refuse: reject }));
    await open();
    await act(() => useChatStore.getState().newChat());
    type(first);
    await press("Enter");
    return { stopped: () => act(async () => settle.stopped()), refuse: (words: string) => act(async () => settle.refuse(new Error(words))) };
  }

  it("goes back quietly ahead of newer typing when Stop comes before the chat began", async () => {
    const first = await starting("Rebuild the backup job");
    type("and tell me");
    await click(button("Stop"));
    await first.stopped();
    expect(box().value).toBe("Rebuild the backup job\n\nand tell me");
    expect(useChatStore.getState().chatId).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Start a terminal chat instead")).toBeNull();
    expect(calls("chat_close")).toEqual([{ chatId: "chat-9" }]);
  });

  it("goes back ahead of newer typing with the reason when the new chat cannot start", async () => {
    const first = await starting("Rebuild the backup job");
    type("and tell me");
    await first.refuse("Claude Code is not installed.");
    expect(box().value).toBe("Rebuild the backup job\n\nand tell me");
    expect(screen.getByRole("alert")).toHaveTextContent("Claude Code is not installed.");
  });

  it("goes to the new chat's box, with what was typed behind it, when another chat shows by then", async () => {
    const first = await starting("Rebuild the backup job");
    type("and tell me");
    await act(() => useChatStore.getState().openChat("chat-1"));
    await first.stopped();
    expect(box().value).toBe("");
    await act(() => useChatStore.getState().newChat());
    expect(box().value).toBe("Rebuild the backup job\n\nand tell me");
  });

  it.each([
    ["is refused", () => Promise.reject(new Error("This chat was closed."))],
    ["waits in a chat that is gone", () => Promise.resolve({ outcome: "waiting" })],
  ])("goes to the new chat's box when it left just as the chat before it failed to start, and %s", async (_how, answer) => {
    const settle: Array<(result: Promise<unknown>) => void> = [];
    answers.chat_start = { chatId: "chat-9" };
    answers.chat_send = () => new Promise((resolve) => settle.push(resolve));
    await open();
    await act(() => useChatStore.getState().newChat());
    type("First");
    await press("Enter");
    type("Second");
    await press("Enter");
    type("Third");
    await act(async () => settle[0](Promise.reject(new Error("Claude Code is not installed."))));
    await act(async () => settle[1](answer()));
    expect(useChatStore.getState().chatId).toBeNull();
    expect(box().value).toBe("First\n\nSecond\n\nThird");
    expect(Object.keys(useChatStore.getState().composerDrafts)).toEqual(["new"]);
  });

  it.each([
    ["in the order they were sent", [0, 1]],
    ["the other way around", [1, 0]],
  ])("goes back in the order it was typed, when two are refused %s", async (_how, order) => {
    const refuse: Array<(err: Error) => void> = [];
    answers.chat_send = () => new Promise((_resolve, reject) => refuse.push(reject));
    await replying();
    type("First");
    await press("Enter");
    type("Second");
    await press("Enter");
    type("Third");
    for (const at of order) await act(async () => refuse[at](new Error("no network")));
    expect(box().value).toBe("First\n\nSecond\n\nThird");
  });

  it("goes behind one that waited before it, and ahead of one that waited after it, when their new chat fails", async () => {
    const settle: Record<string, (result: Promise<unknown>) => void> = {};
    answers.chat_start = { chatId: "chat-9" };
    answers.chat_send = ({ text }: { text: string }) => new Promise((resolve) => (settle[text] = resolve));
    await open();
    await act(() => useChatStore.getState().newChat());
    for (const text of ["Alpha", "Bravo", "Charlie", "Delta"]) {
      type(text);
      await press("Enter");
      if (text === "Bravo") push(waiting("Bravo"), "chat-9");
      if (text === "Delta") push(waiting("Bravo", "Delta"), "chat-9");
    }
    type("typed");
    await act(async () => settle.Alpha(Promise.reject(new Error("Claude Code is not installed."))));
    await act(async () => settle.Charlie(Promise.reject(new Error("This chat was closed."))));
    expect(box().value).toBe("Alpha\n\nBravo\n\nCharlie\n\nDelta\n\ntyped");
  });

  it("goes ahead of all of it when the one put back before was changed since", async () => {
    const refuse: Array<(err: Error) => void> = [];
    answers.chat_send = () => new Promise((_resolve, reject) => refuse.push(reject));
    await replying();
    type("First");
    await press("Enter");
    type("Second");
    await press("Enter");
    await act(async () => refuse[0](new Error("no network")));
    type("First, but slowly");
    await act(async () => refuse[1](new Error("no network")));
    expect(box().value).toBe("Second\n\nFirst, but slowly");
  });

  it("goes back in its own chat's box, also when that chat was left", async () => {
    let refuse = (_err: Error) => {};
    answers.chat_send = () => new Promise((_resolve, reject) => (refuse = reject));
    await open();
    type("Check nas-01");
    await press("Enter");
    type("today");
    await act(() => useChatStore.getState().openChat("chat-2"));
    type("other");
    await act(async () => refuse(new Error("no network")));
    expect(box().value).toBe("other");
    await act(() => useChatStore.getState().openChat("chat-1"));
    expect(box().value).toBe("Check nas-01\n\ntoday");
  });

  it("goes back ahead of newer typing when a paused chat could not carry on", async () => {
    let refuse = (_err: Error) => {};
    answers.chat_continue = () => new Promise((_resolve, reject) => (refuse = reject));
    await open();
    emit({ type: "paused", reason: "vault_locked", vault: { id: "v", name: "Work", kind: "personal", path: "/w" }, cause: "locked", closed: [] });
    type("Go on");
    await press("Enter");
    type("carefully");
    await act(async () => refuse(new Error("no network")));
    expect(calls("chat_continue")).toEqual([{ chatId: "chat-1", text: "Go on" }]);
    expect(box().value).toBe("Go on\n\ncarefully");
  });

  it("is in the box also when the pane was drawn again meanwhile", async () => {
    let refuse = (_err: Error) => {};
    answers.chat_send = () => new Promise((_resolve, reject) => (refuse = reject));
    const first = render(<ChatView />);
    await screen.findAllByText("Hello chat-1");
    type("Check nas-01");
    await press("Enter");
    first.unmount();
    render(<ChatView />);
    await act(async () => refuse(new Error("no network")));
    expect(box().value).toBe("Check nas-01");
  });
});

describe("the list", () => {
  it("says how many wait and that the agent reads them after this step, only when that is true for all", async () => {
    await replying();
    push(waiting("One"));
    expect(screen.getByRole("heading", { name: "1 message waiting" })).toBeInTheDocument();
    expect(screen.getByText("Claude reads it after this step")).toBeInTheDocument();
    push(waiting("One", "Two"));
    expect(screen.getByRole("heading", { name: "2 messages waiting" })).toBeInTheDocument();
    expect(screen.getByText("Claude reads them after this step")).toBeInTheDocument();
    push({ held: false, messages: [waits("One")] });
    expect(screen.getByText("Claude reads it after this reply")).toBeInTheDocument();
    push({ held: false, messages: [waits("One"), waits("Two")] });
    expect(screen.getByText("Claude reads them after this reply")).toBeInTheDocument();
    push({ held: false, midReply: true, messages: [waits("One", "unsure"), waits("Two")] });
    expect(screen.queryByText(/after this/)).toBeNull();
    push({ held: true, midReply: true, messages: [waits("One"), waits("Two")] });
    expect(screen.queryByText(/after this/)).toBeNull();
  });

  it("says that held messages were not sent and how to send them", async () => {
    await open();
    push({ held: true, messages: [waits("One"), waits("Two")] });
    expect(screen.getByRole("heading", { name: /2 messages on hold/ })).toHaveTextContent("Not sent. Send a new message and these go with it, or press Send now on one.");
    push({ held: true, messages: [waits("One")] });
    expect(screen.getByRole("heading", { name: /1 message on hold/ })).toHaveTextContent("Not sent. Send a new message and this goes with it, or press Send now.");
    push({ held: true, messages: [waits("One", "unsure")] });
    expect(screen.getByRole("heading", { name: /1 message on hold/ })).toHaveTextContent("Not sent again by itself. Press Send now, or remove it.");
  });

  it("turns the buttons off on a message being sent, and warns on one that may have been read", async () => {
    await replying();
    push({ held: false, messages: [waits("Backup?", "unsure"), waits("No restarts", "sending")] });
    expect(row("No restarts")).toHaveTextContent("Being sent");
    expect(row("Backup?")).toHaveTextContent("May already have been read");
    for (const name of ["Send now", "Edit", "Remove"]) {
      expect(button(name, row("No restarts"))).toBeDisabled();
      expect(button(name, row("Backup?"))).toBeEnabled();
    }
  });

  it("asks for an edit of a message a password was taken out of, and lets nothing else be done with it but Remove", async () => {
    await open();
    push({ held: true, messages: [{ ...waits("Log in with [secret]"), needsEdit: true }] });
    const line = row("Log in with [secret]");
    expect(line).toHaveTextContent("A password was removed. Edit it before sending.");
    expect(button("Send now", line)).toBeDisabled();
    expect(button("Send now", line).title).toBe("Edit it before sending");
    expect(button("Edit", line)).toBeEnabled();
    expect(button("Remove", line)).toBeEnabled();
    expect(screen.getByRole("heading", { name: /1 message on hold/ })).toHaveTextContent("Not sent. Edit it first, or remove it.");
    push({ held: true, messages: [{ ...waits("Log in with [secret]"), needsEdit: true }, waits("Two")] });
    push({ held: true, messages: [{ ...waits("Log in with [secret]", "unsure"), needsEdit: true }] });
    expect(row("Log in with [secret]")).toHaveTextContent("May already have been read. A password was removed.");
  });

  it("promises only the plain messages to go with a new one when others on hold cannot", async () => {
    await open();
    const says = (words: string) => expect(screen.getByRole("heading", { name: /messages on hold/ })).toHaveTextContent(words);
    push({ held: true, messages: [waits("One", "unsure"), waits("Two")] });
    says("Send a new message and the unmarked one goes with it.");
    push({ held: true, messages: [{ ...waits("Log in with [secret]"), needsEdit: true }, waits("Two"), waits("Three")] });
    says("Send a new message and the unmarked ones go with it.");
    push({ held: true, messages: [waits("One", "unsure"), { ...waits("Log in with [secret]"), needsEdit: true }] });
    says("None of these goes by itself.");
  });

  it("does not say the agent reads a message next that needs an edit first", async () => {
    await replying();
    push({ held: false, messages: [{ ...waits("Log in with [secret]"), needsEdit: true }, waits("Two")] });
    expect(screen.queryByText(/after this/)).toBeNull();
  });

  it("is read out politely as it changes", async () => {
    await open();
    const live = document.querySelector("[aria-live=polite]")!;
    expect(live).toHaveTextContent("");
    push(waiting("One", "Two"));
    expect(live).toHaveTextContent("2 messages waiting");
    push({ held: true, messages: [waits("One")] });
    expect(live).toHaveTextContent("1 message on hold");
  });

  it("keeps the chat working between two replies, while a message is on its way", async () => {
    await replying();
    push({ held: false, messages: [waits("Next", "sending")] });
    emit({ type: "turn_ended", outcome: "done" });
    expect(button("Stop")).toBeEnabled();
    expect(screen.getByText("Claude is working")).toBeInTheDocument();
    expect(renderHook(() => useRunningHere()).result.current.get("chat-1")).toBe(true);
    push(EMPTY);
    expect(renderHook(() => useRunningHere()).result.current.get("chat-1")).toBe(false);
  });

  it("tells a chat list on screen when only the waiting list changes", async () => {
    await open();
    const { result } = renderHook(() => useRunningHere());
    expect(result.current.get("chat-1")).toBe(false);
    push({ held: false, messages: [waits("Next", "sending")] });
    expect(result.current.get("chat-1")).toBe(true);
  });
});

describe("a list that cannot be read", () => {
  const UNREAD = "The waiting messages of this chat could not be read. Try again.";
  const shown = () => screen.queryByText(UNREAD);

  /** The chat open while its list cannot be read; `works` lets the next ask through. */
  async function unread() {
    let fails = true;
    answers.chat_queue_list = () => (fails ? Promise.reject(new Error(UNREAD)) : waiting("One"));
    await open();
    expect(shown()).toBeInTheDocument();
    noList();
    return { works: () => (fails = false) };
  }

  it("says so in the chat, and is asked for again when the chat is shown again", async () => {
    const { works } = await unread();
    works();
    await act(() => useChatStore.getState().openChat("chat-2"));
    expect(shown()).toBeNull();
    await act(() => useChatStore.getState().openChat("chat-1"));
    expect(rows()).toHaveLength(1);
    expect(shown()).toBeNull();
  });

  it("is asked for again once the user sent a message", async () => {
    const { works } = await unread();
    works();
    type("Go on");
    await press("Enter");
    expect(rows()).toHaveLength(1);
    expect(shown()).toBeNull();
    expect(calls("chat_queue_list")).toHaveLength(2);
  });

  it("is not asked for again after a message when it was read", async () => {
    await open();
    type("Go on");
    await press("Enter");
    expect(calls("chat_queue_list")).toHaveLength(1);
  });
});

describe("Send now", () => {
  it("sends the row's message, and says that it stops the reply", async () => {
    await replying();
    push(waiting("One", "Two"));
    const now = button("Send now", row("Two"));
    expect(now.title).toBe("Stop the reply and send this now");
    expect(now).toHaveAccessibleDescription("Two");
    await click(now);
    expect(calls("chat_send_now")).toEqual([{ chatId: "chat-1", id: "id of Two" }]);
    expect(box()).toHaveFocus();
  });

  it.each([["Cmd", { metaKey: true }], ["Ctrl", { ctrlKey: true }]])("sends what is typed on %s+Enter while a reply runs", async (_name, keys) => {
    await replying();
    type("Stop that");
    await press("Enter", keys);
    expect(calls("chat_send_now")).toEqual([{ chatId: "chat-1", text: "Stop that" }]);
    expect(calls("chat_send")).toEqual([]);
    expect(box().value).toBe("");
  });

  it("is an ordinary send with no reply running", async () => {
    await open();
    type("Hello");
    await press("Enter", { metaKey: true });
    expect(calls("chat_send")).toEqual([{ chatId: "chat-1", text: "Hello" }]);
    expect(calls("chat_send_now")).toEqual([]);
  });

  it("keeps the words and shows why when it fails", async () => {
    answers.chat_send_now = () => Promise.reject(new Error("The reply could not be stopped."));
    await replying();
    type("Stop that");
    await press("Enter", { metaKey: true });
    expect(box().value).toBe("Stop that");
    expect(screen.getByRole("alert")).toHaveTextContent("The reply could not be stopped.");
  });

  it("shows why over the box when a message still on the list did not go, and only a toast when it is gone", async () => {
    const info = vi.spyOn(toast, "info").mockReturnValue("");
    answers.chat_send_now = () => Promise.reject(new Error("Claude Code is not signed in."));
    await open();
    push({ held: true, messages: [waits("One")] });
    await click(button("Send now", row("One")));
    expect(screen.getByRole("alert")).toHaveTextContent("Claude Code is not signed in.");
    expect(info).not.toHaveBeenCalled();
    answers.chat_send_now = () => {
      push(EMPTY);
      return Promise.reject(new Error("That message is not waiting any more."));
    };
    await click(button("Send now", row("One")));
    expect(info).toHaveBeenCalledWith("That message is not waiting any more.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens an ended chat again, whose held messages show and wait with Edit for Continue", async () => {
    answers.chat_saved_latest = { status: "saved", damaged: 0, chat: saved("chat-1", false) };
    answers.chat_queue_list = { held: true, messages: [waits("One")] };
    await open();
    const edit = button("Edit", row("One"));
    expect(edit).toBeDisabled();
    expect(edit.title).toBe("Continue the chat to edit this");
    await click(button("Send now", row("One")));
    expect(calls("chat_send_now")).toEqual([{ chatId: "chat-1", id: "id of One" }]);
    push({ held: true, messages: [waits("One", "sending")] });
    expect(button("Continue")).toBeDisabled();
    await click(button("Stop"));
    expect(calls("chat_interrupt")).toEqual([{ chatId: "chat-1" }]);
    emit({ type: "continued" });
    expect(box()).toBeEnabled();
  });
});

describe("Edit and Remove", () => {
  it("puts the message ahead of what is typed, with the focus in the box", async () => {
    answers.chat_queue_take = { text: "One" };
    await replying();
    push(waiting("One"));
    type("typed");
    await click(button("Edit", row("One")));
    expect(calls("chat_queue_take")).toEqual([{ chatId: "chat-1", id: "id of One" }]);
    expect(box().value).toBe("One\n\ntyped");
    expect(box()).toHaveFocus();
  });

  it("puts two in the box in the order they were typed, whichever is edited first", async () => {
    answers.chat_queue_take = ({ id }: { id: string }) => ({ text: id.replace("id of ", "") });
    await replying();
    push(waiting("One", "Two", "Three"));
    type("typed");
    for (const text of ["Two", "One", "Three"]) await click(button("Edit", row(text)));
    expect(box().value).toBe("One\n\nTwo\n\nThree\n\ntyped");
  });

  it("loses nothing when a refused message comes back in the same moment", async () => {
    let taken = (_answer: { text: string }) => {};
    let refuse = (_err: Error) => {};
    answers.chat_queue_take = () => new Promise((resolve) => (taken = resolve));
    answers.chat_send = () => new Promise((_resolve, reject) => (refuse = reject));
    await replying();
    push(waiting("One"));
    type("Refused");
    await press("Enter");
    await click(button("Edit", row("One")));
    await act(async () => {
      taken({ text: "One" });
      refuse(new Error("no network"));
    });
    expect(box().value).toBe("One\n\nRefused");
  });

  it("puts it in the box of its own chat when another chat shows by then", async () => {
    let taken = (_answer: { text: string }) => {};
    answers.chat_queue_take = () => new Promise((resolve) => (taken = resolve));
    await replying();
    push(waiting("One"));
    await click(button("Edit", row("One")));
    await act(() => useChatStore.getState().openChat("chat-2"));
    await act(async () => taken({ text: "One" }));
    expect(box().value).toBe("");
    await act(() => useChatStore.getState().openChat("chat-1"));
    expect(box().value).toBe("One");
  });

  it("takes the newest one that can be taken with Up in an empty box, once", async () => {
    let taken = (_answer: { text: string }) => {};
    answers.chat_queue_take = () => new Promise((resolve) => (taken = resolve));
    await replying();
    push({ held: false, messages: [waits("One"), waits("Two"), waits("Three", "sending")] });
    type("typing");
    await press("ArrowUp");
    expect(calls("chat_queue_take")).toEqual([]);
    type("");
    await press("ArrowUp");
    await press("ArrowUp", { repeat: true });
    expect(calls("chat_queue_take")).toEqual([{ chatId: "chat-1", id: "id of Two" }]);
    await act(async () => taken({ text: "Two" }));
    expect(box().value).toBe("Two");
  });

  it("leaves every key to an input method that is composing", async () => {
    await replying();
    push(waiting("One"));
    await press("ArrowUp", { isComposing: true });
    type("にほん");
    await press("Enter", { isComposing: true });
    await press("Enter", { isComposing: true, metaKey: true });
    expect([...calls("chat_queue_take"), ...calls("chat_send"), ...calls("chat_send_now")]).toEqual([]);
  });

  it("shows what else went wrong as an error, and only who was first as news", async () => {
    const info = vi.spyOn(toast, "info").mockReturnValue("");
    const error = vi.spyOn(toast, "error").mockReturnValue("");
    await open();
    push(waiting("One"));
    const fails = (message: string) => {
      answers.chat_queue_take = answers.chat_queue_remove = () => Promise.reject(new Error(message));
    };
    fails("The waiting messages of this chat could not be read. Try again.");
    await click(button("Edit", row("One")));
    await click(button("Remove", row("One")));
    expect(error.mock.calls).toEqual([["The waiting messages of this chat could not be read. Try again."], ["The waiting messages of this chat could not be read. Try again."]]);
    fails("That message is already being sent.");
    await click(button("Edit", row("One")));
    fails("That message is not waiting any more.");
    await click(button("Remove", row("One")));
    expect(info.mock.calls).toEqual([["That message is already being sent."], ["That message is not waiting any more."]]);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it("says in a toast that another screen was first, and leaves the box alone", async () => {
    const info = vi.spyOn(toast, "info").mockReturnValue("");
    answers.chat_queue_take = () => Promise.reject(new Error("That message is not waiting any more."));
    await replying();
    push(waiting("One"));
    type("typed");
    await click(button("Edit", row("One")));
    expect(info).toHaveBeenCalledWith("That message is not waiting any more.");
    expect(box().value).toBe("typed");
  });

  it("removes a message, and the keyboard goes on at the next one, then in the box", async () => {
    await replying();
    push(waiting("One", "Two"));
    answers.chat_queue_remove = ({ id }: { id: string }) => push(id === "id of One" ? waiting("Two") : EMPTY);
    await click(button("Remove", row("One")));
    expect(calls("chat_queue_remove")).toEqual([{ chatId: "chat-1", id: "id of One" }]);
    expect(button("Remove", row("Two"))).toHaveFocus();
    await click(button("Remove", row("Two")));
    noList();
    expect(box()).toHaveFocus();
  });
});

describe("a double-click", () => {
  it.each([
    ["Remove", "chat_queue_remove"],
    ["Edit", "chat_queue_take"],
    ["Send now", "chat_send_now"],
  ])("on %s does not reach the row that moves under the pointer", async (name, channel) => {
    await replying();
    push(waiting("One", "Two"));
    const before = invoke.mock.calls.length;
    await act(async () => void fireEvent.click(button(name, row("Two")), { detail: 1 }));
    const once = invoke.mock.calls.slice(before).map(([c]) => c);
    expect(once).toContain(channel);
    push(waiting("One"));
    await act(async () => void fireEvent.click(button(name, row("One")), { detail: 2 }));
    expect(calls(channel)).toHaveLength(1);
  });
});

describe("Stop", () => {
  it("leaves the focus in the box when it is clicked", async () => {
    await replying();
    button("Stop").focus();
    await click(button("Stop"));
    expect(calls("chat_interrupt")).toHaveLength(1);
    expect(box()).toHaveFocus();
  });

  it("does not send what is typed when Enter is still held down from it", async () => {
    await replying();
    type("Not yet");
    await press("Enter", { repeat: true });
    expect(calls("chat_send")).toEqual([]);
    expect(box().value).toBe("Not yet");
  });
});

describe("each chat's own list", () => {
  it("is asked for when the chat opens, and stays with its chat", async () => {
    answers.chat_queue_list = ({ chatId }: { chatId: string }) => (chatId === "chat-1" ? { held: true, messages: [waits("One")] } : EMPTY);
    await open();
    expect(rows()).toHaveLength(1);
    await act(() => useChatStore.getState().openChat("chat-2"));
    noList();
    push({ held: true, messages: [waits("One"), waits("From the phone")] });
    noList();
    answers.chat_queue_list = new Promise(() => {});
    await act(() => useChatStore.getState().openChat("chat-1"));
    expect(rows()).toHaveLength(2);
  });

  it("takes a push over an answer that was asked for before it", async () => {
    let answer = (_list: WaitingList) => {};
    answers.chat_queue_list = () => new Promise((resolve) => (answer = resolve));
    await open();
    push(waiting("New"));
    await act(async () => answer(waiting("Old")));
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining("New")]);
  });

  it("is gone with a deleted chat and with the account that ended, also when its answer comes late", async () => {
    await open();
    push(waiting("One"));
    act(() => useChatStore.getState().forget("chat-1"));
    noList();
    expect(useWaitingStore.getState().lists).toEqual({});

    let answer = (_list: WaitingList) => {};
    answers.chat_queue_list = () => new Promise((resolve) => (answer = resolve));
    await act(() => useChatStore.getState().openChat("chat-2"));
    act(() => useChatStore.getState().followAccount(null, true));
    await act(async () => answer(waiting("Secret plan")));
    push(waiting("Secret plan"), "chat-2");
    expect(useWaitingStore.getState().lists).toEqual({});
  });
});

describe("a message read during the reply", () => {
  it("shows as the user's own where it was read, without Rewind, and the reply goes on", async () => {
    await replying();
    emit({ type: "text_delta", text: "I look at the log." });
    emit({ type: "user_message", text: "No restarts\n\nCheck nas-01", midReply: true, waitingIds: ["a", "b"] });
    emit({ type: "text_delta", text: "Understood." });
    const said = document.querySelectorAll("[data-cv-chat-user]");
    expect(said[said.length - 1].textContent).toBe("No restarts\n\nCheck nas-01");
    expect(button("Stop")).toBeEnabled();
    emit({ type: "turn_ended", outcome: "done" });
    openMessageMenu(2);
    expect(screen.getByRole("menuitem", { name: "Copy" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Rewind to here" })).toBeNull();
  });
});
