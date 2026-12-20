import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../lib/electron", () => ({
  invoke: vi.fn(async (channel: string) => (channel === "chat_list" ? { status: "saved", damaged: 0, chats: [] } : undefined)),
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn(() => () => undefined),
}));

import SideRail from "../SideRail";
import { useShellStore } from "../../../../stores/shellStore";

const initial = useShellStore.getState();

beforeEach(() => useShellStore.setState(initial, true));

describe("the side rail of a narrow window", () => {
  it("keeps the Chats and Vaults switch and the chat list's New chat in line, 12px in from both sides", () => {
    render(<SideRail vaults={<div />} />);
    const switcher = screen.getByRole("radiogroup", { name: "Show in this panel" }).parentElement!;
    const head = screen.getByRole("button", { name: "New chat" }).closest<HTMLElement>("[data-cv-chat-list-head]")!;
    expect(switcher).toHaveClass("px-3");
    expect(head).toHaveClass("px-3");
  });

  it("ends with the account footer under both views, so it stays in reach on Chats and on Vaults", () => {
    render(<SideRail vaults={<div>vault tree</div>} />);
    const rail = screen.getByRole("complementary", { name: "Chats and vaults" });
    const account = rail.querySelector("[data-cv-account-footer]")!;
    expect(account).toBeTruthy();
    for (const view of ["chats", "vaults"] as const) {
      act(() => useShellStore.getState().setRailView(view));
      expect(account.isConnected).toBe(true);
      expect(account.closest("[hidden]")).toBeNull();
    }
    const views = [...rail.querySelectorAll(":scope > [hidden], :scope > div.flex-1")];
    for (const v of views) expect(v.compareDocumentPosition(account) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
