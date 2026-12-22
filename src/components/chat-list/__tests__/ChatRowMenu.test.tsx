/** Right-clicking a chat row opens the same menu as its "..." button. */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/electron", () => ({ invoke: vi.fn(), listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));

import ChatRow, { type ChatRowActions } from "../ChatRow";
import type { ChatListEntry } from "../../../lib/chatGroups";

const NOW = new Date(2026, 11, 3, 15, 0).getTime();

const entry = (more: Partial<ChatListEntry> = {}): ChatListEntry => ({
  id: "chat-1",
  kind: "native",
  provider: "claude",
  title: "Check the nightly backups",
  updatedAt: NOW,
  pinned: false,
  archived: false,
  activity: "idle",
  ...more,
});

function actions(): ChatRowActions {
  return { open: vi.fn(), pin: vi.fn(), archive: vi.fn(), rename: vi.fn(), remove: vi.fn(), endTerminal: vi.fn() };
}

function show(e: ChatListEntry, a: ChatRowActions) {
  render(<ChatRow entry={e} open={false} today={NOW} actions={a} />);
  return screen.getByTitle(e.title);
}

const labels = () => screen.getAllByRole("menuitem").map((item) => item.textContent);

describe("the chat row's right-click menu", () => {
  it("opens the menu of the row's More button: Pin, Archive, Rename, then Delete", async () => {
    show(entry(), actions());
    fireEvent.contextMenu(screen.getByTitle("Check the nightly backups"), { clientX: 40, clientY: 60 });
    const menu = await screen.findByRole("menu", { name: "Check the nightly backups actions" });
    expect(labels()).toEqual(["Pin", "Archive", "Rename", "Delete"]);
    expect(within(menu).getByRole("separator")).toBeInTheDocument();
  });

  it("runs the chosen action on the row's chat and closes", async () => {
    const a = actions();
    const e = entry({ pinned: true });
    show(e, a);
    fireEvent.contextMenu(screen.getByTitle(e.title), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unpin" }));
    expect(a.pin).toHaveBeenCalledWith(e, false);
    fireEvent.contextMenu(screen.getByTitle(e.title), { clientX: 10, clientY: 10 });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(a.remove).toHaveBeenCalledWith(e);
  });

  it("closes on Escape", async () => {
    show(entry(), actions());
    fireEvent.contextMenu(screen.getByTitle("Check the nightly backups"), { clientX: 10, clientY: 10 });
    await screen.findByRole("menu");
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("offers End terminal chat on a terminal chat", async () => {
    const a = actions();
    const e = entry({ id: "t-1", kind: "terminal", activity: "running", title: "Claude Code in a terminal" });
    show(e, a);
    fireEvent.contextMenu(screen.getByTitle(e.title), { clientX: 10, clientY: 10 });
    expect(await screen.findAllByRole("menuitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("menuitem", { name: "End terminal chat" }));
    expect(a.endTerminal).toHaveBeenCalledWith(e);
  });
});
