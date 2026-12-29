/** How the chats pane reads at a glance: what a group holds, which chat is open, and where a run's marks stand. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatListItem } from "../../../stores/chatListStore";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));

import ChatList from "../ChatList";
import { useChatListStore } from "../../../stores/chatListStore";
import { useChatStore } from "../../../stores/chatStore";
import { useTerminalChatStore } from "../../../stores/terminalChatStore";

const NOW = Date.now();
const initialChat = useChatStore.getState();
const initialList = useChatListStore.getState();

function item(chatId: string, title: string, more: Partial<ChatListItem> = {}): ChatListItem {
  return { chatId, provider: "claude", title, createdAt: NOW, updatedAt: NOW, pinned: false, archived: false, live: false, running: false, paused: false, ...more };
}

const CHATS = [
  item("chat-pinned", "Weekly patch round", { pinned: true }),
  item("chat-open", "Check the disks"),
  item("chat-run", "Night watch", { scheduleId: "night", ranLate: true }),
];

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "chat_list") return { status: "saved", damaged: 0, chats: CHATS };
    if (channel === "scheduled_list") return { saving: "saved", scheduled: [{ id: "night", name: "Night watch", paused: false, waiting: null }] };
    return undefined;
  });
  useChatStore.setState({ ...initialChat, chatId: "chat-open" }, true);
  useChatListStore.setState(initialList, true);
  useTerminalChatStore.setState({ chats: [], openId: null });
});

const row = (chatId: string) => document.querySelector<HTMLElement>(`[data-cv-chat-entry="${chatId}"]`)!;
const title = (chatId: string) => row(chatId).querySelector<HTMLElement>("[data-cv-chat-title]")!;

async function shown() {
  render(<ChatList />);
  await waitFor(() => expect(row("chat-run")?.querySelector("[data-cv-chat-schedule-name]")).toBeTruthy());
}

describe("the chats pane", () => {
  it("says at the head of each group how many chats it holds", async () => {
    await shown();
    const pinned = within(screen.getByRole("region", { name: "Pinned" }));
    expect(pinned.getByRole("heading", { name: "Pinned" }).parentElement).toHaveTextContent("Pinned1");
    expect(within(screen.getByRole("region", { name: "Today" })).getByText("2")).toBeInTheDocument();
  });

  it("marks the open chat's name with weight and ink, not by its fill alone", async () => {
    await shown();
    expect(title("chat-open").closest(".font-medium")).toHaveClass("text-ink");
    expect(title("chat-pinned").closest(".font-medium")).toBeNull();
  });

  it("ends rows that went up at a line, and keeps the scroll bar's room so nothing moves when the list grows", async () => {
    await shown();
    const scroller = row("chat-open").closest<HTMLElement>(".overflow-y-auto")!;
    expect(scroller).toHaveClass("[scrollbar-gutter:stable]");
    expect(scroller).not.toHaveAttribute("data-scrolled");
    scroller.scrollTop = 40;
    fireEvent.scroll(scroller);
    expect(scroller).toHaveAttribute("data-scrolled");
    scroller.scrollTop = 0;
    fireEvent.scroll(scroller);
    expect(scroller).not.toHaveAttribute("data-scrolled");
  });

  it("stands a run's drawing, name and time on one line, with its schedule right under the name", async () => {
    await shown();
    const line = row("chat-run").querySelector("[data-cv-chat-schedule-name]")!;
    const detail = line.closest(".row-start-2")!;
    const [drawing, name, time] = ["[data-cv-chat-kind]", "[data-cv-chat-title]", ".tabular-nums"].map((css) => detail.parentElement!.querySelector(css)!.closest(".row-start-1"));
    expect(new Set([drawing, name, time]).size).toBe(3);
    // A box with a height of its own around the drawing or the time would push the name off their line.
    for (const cell of [drawing!, time!]) expect(cell.querySelector("[class*='h-9'], .items-start")).toBeNull();
  });

  it("puts a run's mark and late note on the line that names its scheduled chat, so its name lines up", async () => {
    await shown();
    const line = row("chat-run").querySelector("[data-cv-chat-schedule-name]")!.parentElement!;
    expect(line.querySelector("[data-cv-chat-scheduled]")).not.toBeNull();
    expect(line.querySelector("[data-cv-chat-ran-late]")).not.toBeNull();
    expect(line.contains(title("chat-run"))).toBe(false);
  });
});
