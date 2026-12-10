import { render, screen } from "@testing-library/react";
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
});
