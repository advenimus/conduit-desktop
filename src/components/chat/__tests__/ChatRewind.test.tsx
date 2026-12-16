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
import { REWIND_TIP } from "../RewindTip";
import { openMessageMenu } from "./messageMenu";
import { useChatStore } from "../../../stores/chatStore";
import { useOpenSessionsStore } from "../../../stores/openSessionsStore";
import { useSessionStore } from "../../../stores/sessionStore";

const initial = useChatStore.getState();
const PLAN = {
  text: "Also restart it tonight at 11 pm.",
  messages: 1,
  staysDone: [
    { id: "t3", tool: "connection_open_entry", target: "hd-backup", summary: null, outcome: "done" },
    { id: "t4", tool: "terminal_execute", target: "hd-backup", summary: "systemctl restart veeam-agent", outcome: "done" },
  ],
  sessions: ["s-backup"],
};

function emit(event: ChatEvent) {
  act(() => listeners.get("chat:event")!({ payload: { chatId: "chat-1", event } }));
}

function box(): HTMLTextAreaElement {
  return screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
}

/** The chat open in the pane, live, with two turns: the second opened hd-backup. */
async function chatWithTwoTurns() {
  render(<ChatView />);
  await waitFor(() => expect(useChatStore.getState().chatId).toBe("chat-1"));
  emit({ type: "user_message", id: "u1", text: "Patch hd-dc01." });
  emit({ type: "text_delta", text: "Patched." });
  emit({ type: "turn_ended", outcome: "done" });
  emit({ type: "user_message", id: "u2", text: PLAN.text });
  emit({ type: "tool_call", id: "t3", name: "mcp__conduit__connection_open_entry", input: {} });
  emit({ type: "tool_result", id: "t3", output: JSON.stringify({ id: "s-backup" }), isError: false });
  emit({ type: "text_delta", text: "Restarted." });
  emit({ type: "turn_ended", outcome: "done" });
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.localStorage.clear();
  listeners.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: { chatId: "chat-1", provider: "claude", events: [], skipped: 0, live: true } };
    if (channel === "chat_rewind_plan") return PLAN;
    return undefined;
  });
  useChatStore.setState(initial, true);
  useSessionStore.setState({ sessions: [] });
  useOpenSessionsStore.setState({
    sessions: [{ sessionId: "s-backup", name: "hd-backup", connectionType: "ssh", vault: null, entryId: "e-1", openedBy: { kind: "external_agent", name: "Claude" }, takenOver: false }],
  });
});

async function rewindSecond() {
  openMessageMenu(1);
  fireEvent.click(screen.getByRole("menuitem", { name: "Rewind to here" }));
  const dialog = await screen.findByRole("dialog", { name: "Rewind to before this message?" });
  await within(dialog).findByText(/Sessions stay open/);
  return dialog;
}

describe("rewinding a chat from one of your own messages", () => {
  it("offers rewind on your own messages only while the chat is idle", async () => {
    await chatWithTwoTurns();
    expect(openMessageMenu(1)).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Rewind to here" })).toBeEnabled();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    emit({ type: "user_message", id: "u3", text: "And the backup box?" });
    openMessageMenu(1);
    expect(screen.getByRole("menuitem", { name: "Rewind to here" })).toBeDisabled();
  });

  it("first says what goes back, what stays done and that sessions stay open, with closing them unticked", async () => {
    await chatWithTwoTurns();
    const dialog = await rewindSecond();
    expect(invoke).toHaveBeenCalledWith("chat_rewind_plan", { chatId: "chat-1", messageId: "u2" });
    const d = within(dialog);
    expect(d.getByText(/The agent forgets everything after this message; what it did on servers and vaults stays done/)).toBeInTheDocument();
    expect(d.getByText("Open a session to hd-backup")).toBeInTheDocument();
    expect(d.getByText("Run a command on hd-backup: systemctl restart veeam-agent")).toBeInTheDocument();
    expect(d.getByText(/Sessions stay open: hd-backup\./)).toBeInTheDocument();
    expect(d.getByRole("checkbox", { name: "Also close the sessions opened after this point" })).not.toBeChecked();
  });

  it("says a call that was cut off may not have finished", async () => {
    const cutOff = { id: "t12", tool: "terminal_execute", target: "hd-backup", summary: "reboot", outcome: "cut_off" };
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_saved_latest") return { status: "saved", damaged: 0, chat: { chatId: "chat-1", provider: "claude", events: [], skipped: 0, live: true } };
      if (channel === "chat_rewind_plan") return { ...PLAN, staysDone: [...PLAN.staysDone, cutOff] };
      return undefined;
    });
    await chatWithTwoTurns();
    const dialog = await rewindSecond();
    expect(within(dialog).getByText("Run a command on hd-backup: reboot (may not have finished)")).toBeInTheDocument();
    expect(within(dialog).getByText("Open a session to hd-backup")).toBeInTheDocument();
  });

  it("goes back with the sessions left open, and your old text is back in the box", async () => {
    await chatWithTwoTurns();
    const dialog = await rewindSecond();
    fireEvent.click(within(dialog).getByRole("button", { name: "Rewind" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_rewind", { chatId: "chat-1", messageId: "u2", closeSessions: false }));
    emit({ type: "rewound", id: "part-1", messageId: "u2", at: Date.UTC(2026, 11, 3, 10, 31) });
    await waitFor(() => expect(box().value).toBe(PLAN.text));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("puts the rewind tip away for good once you rewind, in this chat and every other", async () => {
    await chatWithTwoTurns();
    expect(screen.getByText(REWIND_TIP)).toBeInTheDocument();
    const dialog = await rewindSecond();
    fireEvent.click(within(dialog).getByRole("button", { name: "Rewind" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(REWIND_TIP)).toBeNull();
    expect(window.localStorage.getItem("conduit.chat.rewindTipSeen")).toBe("1");
  });

  it("closes the sessions opened after the point only when the box is ticked", async () => {
    await chatWithTwoTurns();
    const dialog = await rewindSecond();
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Also close the sessions opened after this point" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Rewind" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_rewind", { chatId: "chat-1", messageId: "u2", closeSessions: true }));
  });
});

describe("the marker of a hidden part", () => {
  async function rewound() {
    await chatWithTwoTurns();
    emit({ type: "rewound", id: "part-1", messageId: "u2", at: Date.UTC(2026, 11, 3, 10, 31) });
    return screen.getByRole("group", { name: "Hidden part" });
  }

  it("says what is hidden and shows it, read only, on request", async () => {
    const marker = await rewound();
    expect(marker).toHaveTextContent("1 message is hidden");
    expect(screen.queryByText("Restarted.")).toBeNull();
    fireEvent.click(within(marker).getByRole("button", { name: "Show hidden part" }));
    expect(within(marker).getByText("Restarted.")).toBeInTheDocument();
    expect(within(marker).queryByRole("button", { name: "Message actions" })).not.toBeNull();
    // Hidden rows reach into the part's gutter and keep their own, so they end on the transcript's right edge.
    const hiddenRows = within(marker).getByText("Restarted.").closest("[data-cv-chat-hidden] > div > div") as HTMLElement;
    expect(hiddenRows.className.split(" ")).toEqual(expect.arrayContaining(["*:-mr-7", "*:pr-7"]));
    fireEvent.click(within(marker).getByRole("button", { name: "Hide it" }));
    expect(screen.queryByText("Restarted.")).toBeNull();
  });

  it("switches back to the hidden version", async () => {
    const marker = await rewound();
    fireEvent.click(within(marker).getByRole("button", { name: "Show hidden part" }));
    fireEvent.click(within(marker).getByRole("button", { name: "Switch back to this version" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("chat_switch_back", { chatId: "chat-1", part: "part-1" }));
  });

  it("lists the sessions opened in the hidden part that are still open, to close", async () => {
    const marker = await rewound();
    const row = within(marker).getByText("hd-backup").closest("[data-cv-hidden-session]") as HTMLElement;
    expect(within(row).queryByRole("button", { name: "Open in tab" })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("open_session_close", { sessionId: "s-backup" }));
    act(() => useOpenSessionsStore.setState({ sessions: [] }));
    expect(marker.querySelector("[data-cv-hidden-session]")).toBeNull();
  });
});

describe("a rewind left open when another chat is shown", () => {
  it("does not stay over the other chat or rewind it", async () => {
    await chatWithTwoTurns();
    await rewindSecond();
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "chat_saved_read") return { chat: { chatId: "chat-2", provider: "claude", events: [], skipped: 0, live: true } };
      if (channel === "chat_rewind_plan") return PLAN;
      return undefined;
    });

    await act(async () => useChatStore.getState().openChat("chat-2"));

    expect(useChatStore.getState().chatId).toBe("chat-2");
    expect(screen.queryByRole("dialog", { name: "Rewind to before this message?" })).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("chat_rewind", expect.objectContaining({ chatId: "chat-2" }));
  });
});
