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

function emit(event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId: "chat-1", event } }));
}

function typeAndSend(text: string) {
  const box = screen.getByRole("textbox", { name: "Message" });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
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

async function startChat() {
  render(<ChatView />);
  typeAndSend("Do the thing");
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_send", expect.anything()));
  emit({ type: "user_message", text: "Do the thing" });
}

describe("a chat that ended in an error", () => {
  it("says it in plain words and keeps what the provider said behind Details", async () => {
    await startChat();
    emit({ type: "turn_ended", outcome: "error", message: "Claude could not finish this reply.", detail: "Resume rejected by --resume-drops-turn: entry 4 [type=user]" });
    const note = document.querySelector("[data-cv-chat-note='error']")!;
    expect(note.textContent).toContain("Claude could not finish this reply.");
    const details = note.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("pre")).not.toBeVisible();
    expect(details.querySelector("summary")!.textContent).toBe("Details");
    expect(details.querySelector("pre")!.textContent).toBe("Resume rejected by --resume-drops-turn: entry 4 [type=user]");
  });

  it("shows no Details when there is nothing more to say", async () => {
    await startChat();
    emit({ type: "turn_ended", outcome: "error", message: "Codex could not start this reply." });
    expect(document.querySelector("[data-cv-chat-note='error'] details")).toBeNull();
  });
});

describe("a message that could not be sent", () => {
  it("shows the plain line with its command as code, and the rest behind Details", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: null };
      if (channel === "chat_start") return { chatId: "chat-1" };
      if (channel === "chat_send") throw new Error("Codex is signed out. Run `codex login` in a terminal.\n\nDetails: approvals go to \"auto_review\"");
      return undefined;
    });
    render(<ChatView />);
    typeAndSend("hello");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Codex is signed out. Run codex login in a terminal.");
    expect(alert.querySelector("code")!.textContent).toBe("codex login");
    const details = alert.parentElement!.querySelector("details")!;
    expect(details.querySelector("pre")!.textContent).toBe('approvals go to "auto_review"');
  });
});

describe("a tool call that failed", () => {
  it("shows its first line beside the icon without opening the row", async () => {
    await startChat();
    emit({ type: "tool_call", id: "t1", name: "mcp__conduit__entry_list", input: {} });
    emit({ type: "tool_result", id: "t1", output: 'This chat cannot reach the vault "Clinic". Vaults it can reach: "Work".', isError: true });
    const row = document.querySelector("[data-cv-chat-tool='error']")!;
    expect(row.querySelector("[data-cv-chat-tool-failure]")!.textContent).toBe('This chat cannot reach the vault "Clinic". Vaults it can reach: "Work".');
  });

  it("shows no line for a call that worked", async () => {
    await startChat();
    emit({ type: "tool_call", id: "t1", name: "mcp__conduit__entry_list", input: {} });
    emit({ type: "tool_result", id: "t1", output: "[]", isError: false });
    expect(document.querySelector("[data-cv-chat-tool-failure]")).toBeNull();
  });
});
