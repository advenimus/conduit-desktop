import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../lib/electron", () => ({
  invoke: vi.fn(async (channel: string) => (channel === "chat_list" ? { status: "saved", damaged: 0, chats: [] } : undefined)),
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn(() => () => undefined),
}));

import ChatsPane from "../ChatsPane";
import { useShellStore } from "../../../../stores/shellStore";

const initial = useShellStore.getState();

beforeEach(() => useShellStore.setState(initial, true));

describe("the chats pane", () => {
  it("keeps New chat 8px below the Chats header, the same gap the Vaults pane keeps", () => {
    render(<ChatsPane />);
    const list = screen.getByRole("button", { name: "New chat" }).closest<HTMLElement>("[data-cv-chat-list]")!;
    const header = screen.getByRole("complementary", { name: "Chats" }).querySelector("[data-cv-pane-header]");
    expect(list.parentElement).toHaveClass("pt-2");
    expect(list.parentElement?.previousElementSibling).toBe(header);
  });

  it("ends with the account footer, under the Scheduled row, as a row of its own", () => {
    render(<ChatsPane />);
    const pane = screen.getByRole("complementary", { name: "Chats" });
    const account = pane.querySelector("[data-cv-account-footer]")!;
    expect(account).toBeTruthy();
    expect(pane.lastElementChild).toBe(account);
    const scheduled = screen.getByRole("button", { name: /Scheduled/ });
    expect(scheduled.compareDocumentPosition(account) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(account.contains(scheduled)).toBe(false);
    expect(account).toHaveClass("border-t", "border-hairline");
  });
});
