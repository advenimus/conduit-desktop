/** Each chat has an approval mode, shown and changed in its header; a new chat starts in the mode used last. */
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
import { newTranscript } from "../../../lib/chatEvents";

const initial = useChatStore.getState();
const NOTE = "Actions run without asking. Always-ask actions still ask.";

function emit(chatId: string, event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId, event } }));
}

const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
const modeControl = () => screen.queryByRole("button", { name: /^Approval mode/ }) as HTMLButtonElement | null;
const currentMode = () => modeControl()?.closest("[data-cv-chat-mode]")?.getAttribute("data-cv-chat-mode") ?? null;
const menuItems = () => screen.getAllByRole("menuitemradio");

async function chooseMode(label: string) {
  fireEvent.click(modeControl()!);
  fireEvent.click(await screen.findByRole("menuitemradio", { name: label }));
}

async function typeAndSend(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.keyDown(box(), { key: "Enter" });
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.objectContaining({ text })));
}

let lastMode = "ask_for_changes";

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  lastMode = "ask_for_changes";
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_start") return { chatId: "chat-1" };
    if (channel === "chat_approval_mode_last") return { mode: lastMode };
    return undefined;
  });
  useChatStore.setState(initial, true);
});

describe("the approval mode of a new chat", () => {
  it("starts in the mode used last", async () => {
    render(<ChatView />);
    await waitFor(() => expect(currentMode()).toBe("ask_for_changes"));
    expect(modeControl()).toHaveTextContent("Ask for changes");
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("starts in Full auto when that was used last, in a warning colour with a note under it", async () => {
    lastMode = "full_auto";
    render(<ChatView />);
    await waitFor(() => expect(currentMode()).toBe("full_auto"));
    expect(modeControl()!.className).toContain("text-warning");
    expect(screen.getByText(NOTE)).toBeInTheDocument();
  });

  it("starts the chat in the mode picked", async () => {
    render(<ChatView />);
    await waitFor(() => expect(modeControl()).not.toBeNull());
    await chooseMode("Ask");
    await typeAndSend("hello");
    expect(invoke).toHaveBeenCalledWith("chat_start", { provider: "claude", approvalMode: "ask" });
  });

  it("shows the note while Full auto is picked, and not once the chat started", async () => {
    render(<ChatView />);
    await waitFor(() => expect(modeControl()).not.toBeNull());
    await chooseMode("Full auto");
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    await typeAndSend("hello");
    emit("chat-1", { type: "approval_mode", mode: "full_auto" });
    emit("chat-1", { type: "user_message", text: "hello" });
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(currentMode()).toBe("full_auto");
  });

  it("still shows the newest saved chat, in the mode it recorded", async () => {
    lastMode = "full_auto";
    const events: ChatEvent[] = [{ type: "approval_mode", mode: "ask" }, { type: "user_message", text: "saved words" }];
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_approval_mode_last") return { mode: lastMode };
      if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: { chatId: "chat-7", provider: "claude", events, skipped: 0, live: false } };
      return undefined;
    });
    render(<ChatView />);
    expect(await inTranscript("saved words")).toBeInTheDocument();
    expect(currentMode()).toBe("ask");
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("starts the next new chat in the mode the last chat used", async () => {
    render(<ChatView />);
    await waitFor(() => expect(modeControl()).not.toBeNull());
    await chooseMode("Full auto");
    await typeAndSend("hello");
    fireEvent.click(screen.getByRole("button", { name: "New chat" }));
    await waitFor(() => expect(currentMode()).toBe("full_auto"));
  });
});

describe("the approval mode of an open chat", () => {
  beforeEach(() => {
    useChatStore.setState({ chatId: "chat-1", transcript: { ...newTranscript("claude", null, "ask"), messages: [{ role: "user", id: "m0", text: "hi" }] } });
  });

  it("changes from the pill and follows what the chat records", async () => {
    render(<ChatView />);
    await chooseMode("Ask for changes");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_set_approval_mode", { chatId: "chat-1", mode: "ask_for_changes" }));
    emit("chat-1", { type: "approval_mode", mode: "ask_for_changes" });
    expect(currentMode()).toBe("ask_for_changes");
  });

  it("says why a change could not be made", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_set_approval_mode") throw new Error("This chat is not open.");
      return undefined;
    });
    render(<ChatView />);
    await chooseMode("Full auto");
    expect(await screen.findByText("This chat is not open.")).toBeInTheDocument();
    expect(currentMode()).toBe("ask");
  });

  it("cannot change once the chat ended", () => {
    useChatStore.setState((s) => ({ transcript: { ...s.transcript, ended: true } }));
    render(<ChatView />);
    expect(modeControl()).toBeDisabled();
    fireEvent.click(modeControl()!);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("lists the three modes with a hint each and a tick on the current one", async () => {
    render(<ChatView />);
    fireEvent.click(modeControl()!);
    await screen.findByRole("menu", { name: "Approval mode" });
    expect(menuItems().map((i) => i.textContent)).toEqual([
      "AskEvery action needs your OK, even looking.",
      "Ask for changesLooking is free. Changing things needs your OK.",
      "Full autoActs freely. Still asks before showing a secret, deleting an entry, or typing a secret somewhere else.",
    ]);
    expect(menuItems().map((i) => i.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(menuItems()[0].querySelector("svg")).not.toBeNull();
    expect(menuItems()[1].querySelector("svg")).toBeNull();
  });

  it("opens with Down, moves with the arrows and closes with Escape", async () => {
    render(<ChatView />);
    fireEvent.keyDown(modeControl()!, { key: "ArrowDown" });
    await screen.findByRole("menu", { name: "Approval mode" });
    await waitFor(() => expect(document.activeElement).toBe(menuItems()[0]));
    fireEvent.keyDown(menuItems()[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(menuItems()[1]);
    fireEvent.keyDown(menuItems()[1], { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(invoke).not.toHaveBeenCalledWith("chat_set_approval_mode", expect.anything());
  });

  it("does not ask again for the mode it already has", async () => {
    render(<ChatView />);
    await chooseMode("Ask");
    expect(invoke).not.toHaveBeenCalledWith("chat_set_approval_mode", expect.anything());
  });

  it("is not shown for a chat saved before chats had modes", () => {
    useChatStore.setState((s) => ({ transcript: { ...s.transcript, approvalMode: null, ended: true } }));
    render(<ChatView />);
    expect(modeControl()).toBeNull();
  });
});
