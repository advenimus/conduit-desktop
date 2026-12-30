import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
vi.mock("../SessionPreview", () => ({ default: () => <div /> }));

import ChatView from "../ChatView";
import { openMessageMenu } from "./messageMenu";
import { useChatStore } from "../../../stores/chatStore";

const initial = useChatStore.getState();
const writeText = vi.fn(async (_text: string) => undefined);

function emit(event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId: "chat-1", event } }));
}

async function openChat(events: ChatEvent[] = []) {
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: { chatId: "chat-1", provider: "claude", events, skipped: 0, live: true } };
    return undefined;
  });
  render(<ChatView />);
  await waitFor(() => expect(useChatStore.getState().chatId).toBe("chat-1"));
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  listeners.clear();
  invoke.mockReset();
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  useChatStore.setState(initial, true);
});

const rows = () => [...document.querySelectorAll<HTMLElement>("[data-cv-chat-tool]")];
const mainLine = (row: HTMLElement) => row.querySelector("[data-cv-chat-tool-label]")!.textContent;
const nameLine = (row: HTMLElement) => row.querySelector("[data-cv-chat-tool-name]")?.textContent ?? null;

describe("a tool call in the chat leads with what it did", () => {
  it("shows the command, path or entry name as the main line, with the tool's name small under it", async () => {
    await openChat([
      { type: "user_message", text: "go" },
      { type: "tool_call", id: "t1", name: "mcp__conduit__terminal_execute", input: { command: "systemctl restart nginx", session_id: "s1" } },
      { type: "tool_result", id: "t1", output: "ok", isError: false },
      { type: "tool_call", id: "t2", name: "mcp__conduit__connection_open_entry", input: { name: "Router admin" } },
      { type: "tool_result", id: "t2", output: "{}", isError: false },
    ]);
    const [first, second] = rows();
    expect([mainLine(first), nameLine(first)]).toEqual(["systemctl restart nginx", "terminal_execute"]);
    expect([mainLine(second), nameLine(second)]).toEqual(["Router admin", "connection_open_entry"]);
  });

  it("shows only the tool's name when the call names nothing it acted on", async () => {
    await openChat([
      { type: "user_message", text: "go" },
      { type: "tool_call", id: "t1", name: "mcp__conduit__web_click", input: { selector: "#save" } },
      { type: "tool_result", id: "t1", output: "ok", isError: false },
    ]);
    const [row] = rows();
    expect([mainLine(row), nameLine(row)]).toEqual(["web_click", null]);
  });

  it("keeps the failure line, and still expands to the output", async () => {
    await openChat([
      { type: "user_message", text: "go" },
      { type: "tool_call", id: "t1", name: "mcp__conduit__terminal_execute", input: { command: "reboot" } },
      { type: "tool_result", id: "t1", output: "Permission denied", isError: true },
    ]);
    const [row] = rows();
    expect(row.querySelector("[data-cv-chat-tool-failure]")!.textContent).toBe("Permission denied");
    expect(row.querySelector("pre")!.textContent).toBe("Permission denied");
  });

  it("says Did not run for a call the user denied, in place of the failure line", async () => {
    await openChat([
      { type: "user_message", text: "go" },
      { type: "tool_call", id: "t1", name: "mcp__conduit__terminal_execute", input: { command: "reboot" } },
      { type: "question", id: "t1", tool: "terminal_execute", input: { command: "reboot" }, kind: "normal", vault: { id: "v", name: "Work" }, detail: { type: "tool_call", tool: "terminal_execute", tool_class: "act", target: "web-01", summary: "reboot" } },
      { type: "question_answered", id: "t1", choice: "deny", note: null },
      { type: "tool_result", id: "t1", output: "The user said no.", isError: true },
    ]);
    const [row] = rows();
    expect(within(row).getByText("Did not run")).toBeInTheDocument();
    expect(row.querySelector("[data-cv-chat-tool-failure]")).toBeNull();
    expect(mainLine(row)).toBe("reboot");
  });
});

describe("copying your own message", () => {
  it("puts the message on the clipboard from Copy in the message's menu", async () => {
    await openChat([
      { type: "user_message", id: "u1", text: "Patch hd-dc01." },
      { type: "text_delta", text: "Patched." },
      { type: "turn_ended", outcome: "done" },
    ]);
    openMessageMenu(0);
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Patch hd-dc01."));
  });

  it("offers Copy in a chat that ended, where Rewind shows off", async () => {
    await openChat([{ type: "user_message", id: "u1", text: "Patch hd-dc01." }, { type: "turn_ended", outcome: "done" }]);
    emit({ type: "ended" });
    openMessageMenu(0);
    expect(screen.getByRole("menuitem", { name: "Rewind to here" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Copy" })).toBeEnabled();
  });
});

describe("stopping a reply", () => {
  it("turns Send into Stop while a reply runs, and back once it ends", async () => {
    await openChat();
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    emit({ type: "user_message", id: "u1", text: "Run the long job" });
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_interrupt", { chatId: "chat-1" }));
    emit({ type: "turn_ended", outcome: "done" });
    emit({ type: "notice", text: "Stopped" });
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(screen.getByText("Stopped")).toBeInTheDocument();
    expect(box()).not.toBeDisabled();
  });

  it("tells you when the reply could not be stopped, and keeps Stop", async () => {
    await openChat();
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_interrupt") throw new Error("This chat is not open.");
      return undefined;
    });
    emit({ type: "user_message", id: "u1", text: "Run the long job" });
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This chat is not open.");
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
  });
});

const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
