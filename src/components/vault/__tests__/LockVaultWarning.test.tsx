import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));

import LockVaultWarning from "../LockVaultWarning";
import { confirmVaultLock } from "../../../stores/lockWarningStore";
import { useChatListStore } from "../../../stores/chatListStore";

const chat = (chatId: string, title: string) => ({ chatId, provider: "claude", title, createdAt: 0, updatedAt: 0, pinned: false, archived: false, live: true, running: true, paused: false });

function answers(using: { chatId: string; sessions: string[] }[]) {
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "vault_lock_chats_in_use") return { chats: using };
    if (channel === "chat_list") return { chats: [chat("patch", "Patch Harbor domain controller"), chat("audit", "Audit admin accounts")] };
    if (channel === "open_vaults_list") return { vaults: [], activeId: null };
    return undefined;
  });
}

const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");

beforeEach(() => {
  invoke.mockReset();
  useChatListStore.setState({ items: [] });
});

describe("locking a vault that chats are using", () => {
  it("goes ahead at once when no chat uses the vault", async () => {
    answers([]);
    render(<LockVaultWarning />);
    let ok = false;
    await act(async () => void (ok = await confirmVaultLock("lin-work", "Work")));
    expect(invoke).toHaveBeenCalledWith("vault_lock_chats_in_use", { vaultId: "lin-work" });
    expect(ok).toBe(true);
    expect(dialog()).toBeNull();
  });

  it("warns first and names each chat using it with its sessions there; Cancel leaves the vault open", async () => {
    answers([{ chatId: "patch", sessions: ["hd-dc01", "hd-backup"] }]);
    render(<LockVaultWarning />);
    let done: Promise<boolean> = Promise.resolve(false);
    act(() => void (done = confirmVaultLock("lin-work", "Work")));
    await waitFor(() => expect(dialog()).not.toBeNull());
    const text = dialog()!.textContent ?? "";
    expect(text).toContain("Lock Work?");
    expect(text).toContain("1 chat is using this vault right now.");
    expect(text).toContain("Patch Harbor domain controller");
    expect(text).toContain("2 sessions open: hd-dc01, hd-backup");
    expect(text).toContain("If you lock it, those sessions close and the chat pauses. It can carry on after you unlock the vault again.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await done).toBe(false);
    await waitFor(() => expect(dialog()).toBeNull());
  });

  it("goes ahead, pausing the chats, when the user says so", async () => {
    answers([{ chatId: "patch", sessions: [] }, { chatId: "audit", sessions: [] }]);
    render(<LockVaultWarning />);
    let done: Promise<boolean> = Promise.resolve(false);
    act(() => void (done = confirmVaultLock("lin-work", "Work")));
    await waitFor(() => expect(dialog()).not.toBeNull());
    const text = dialog()!.textContent ?? "";
    expect(text).toContain("2 chats are using this vault right now.");
    expect(text).toContain("Audit admin accounts");
    expect(text).toContain("If you lock it, the chats pause. They can carry on after you unlock the vault again.");
    fireEvent.click(screen.getByRole("button", { name: "Lock and pause 2 chats" }));
    expect(await done).toBe(true);
  });
});
