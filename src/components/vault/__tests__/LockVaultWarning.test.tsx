import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));

import LockVaultWarning from "../LockVaultWarning";
import { confirmLockAll, confirmVaultLock } from "../../../stores/lockWarningStore";
import { useChatListStore } from "../../../stores/chatListStore";
import { holdUnsaved, useUnsavedArticlesStore } from "../../../stores/unsavedArticlesStore";

const chat = (chatId: string, title: string) => ({ chatId, provider: "claude", title, createdAt: 0, updatedAt: 0, pinned: false, archived: false, live: true, running: true, paused: false });

function answers(using: { chatId: string; sessions: string[] }[] | Record<string, { chatId: string; sessions: string[] }[]>) {
  invoke.mockImplementation(async (channel: string, args?: { vaultId?: string }) => {
    if (channel === "vault_lock_chats_in_use") return { chats: Array.isArray(using) ? using : using[args?.vaultId ?? ""] ?? [] };
    if (channel === "chat_list") return { chats: [chat("patch", "Patch Harbor domain controller"), chat("audit", "Audit admin accounts")] };
    if (channel === "open_vaults_list") return { vaults: [], activeId: null };
    return undefined;
  });
}

const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");

beforeEach(() => {
  invoke.mockReset();
  useChatListStore.setState({ items: [] });
  useUnsavedArticlesStore.setState({ byEditor: {} });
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

describe("locking every open vault at once", () => {
  it("goes ahead at once when no chat uses any of them", async () => {
    answers([]);
    render(<LockVaultWarning />);
    let ok = false;
    await act(async () => void (ok = await confirmLockAll(["lin-work", "lin-home"])));
    expect(invoke).toHaveBeenCalledWith("vault_lock_chats_in_use", { vaultId: "lin-work" });
    expect(invoke).toHaveBeenCalledWith("vault_lock_chats_in_use", { vaultId: "lin-home" });
    expect(ok).toBe(true);
    expect(dialog()).toBeNull();
  });

  it("asks once, naming each chat once with its sessions from every vault, and Cancel locks nothing", async () => {
    answers({
      "lin-work": [{ chatId: "patch", sessions: ["hd-dc01"] }],
      "lin-home": [{ chatId: "patch", sessions: ["nas-01", "hd-dc01"] }, { chatId: "audit", sessions: [] }],
    });
    render(<LockVaultWarning />);
    let done: Promise<boolean> = Promise.resolve(true);
    act(() => void (done = confirmLockAll(["lin-work", "lin-home"])));
    await waitFor(() => expect(dialog()).not.toBeNull());
    const text = dialog()!.textContent ?? "";
    expect(text).toContain("Lock all vaults?");
    expect(text).toContain("2 chats are using your vaults right now.");
    expect(text.match(/Patch Harbor domain controller/g)).toHaveLength(1);
    expect(text).toContain("2 sessions open: hd-dc01, nas-01");
    expect(text).toContain("Audit admin accounts");
    expect(text).toContain("If you lock them, those sessions close and the chats pause. They can carry on after you unlock the vaults again.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await done).toBe(false);
  });

  it("goes ahead, pausing the chats, when the user says so", async () => {
    answers({ "lin-work": [{ chatId: "patch", sessions: [] }] });
    render(<LockVaultWarning />);
    let done: Promise<boolean> = Promise.resolve(false);
    act(() => void (done = confirmLockAll(["lin-work", "lin-home"])));
    await waitFor(() => expect(dialog()).not.toBeNull());
    expect(dialog()!.textContent).toContain("1 chat is using your vaults right now.");
    fireEvent.click(screen.getByRole("button", { name: "Lock and pause 1 chat" }));
    expect(await done).toBe(true);
  });

  it("never holds a lock back when a vault cannot say which chats use it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "vault_lock_chats_in_use") throw new Error("gone");
      return undefined;
    });
    render(<LockVaultWarning />);
    let ok = false;
    await act(async () => void (ok = await confirmLockAll(["lin-work"])));
    expect(ok).toBe(true);
    warn.mockRestore();
  });
});

describe("locking or closing a vault with unsaved article changes", () => {
  it("warns first, naming the articles of that vault only, and Cancel keeps the vault and the changes", async () => {
    answers([]);
    holdUnsaved("editor-1", { vaultId: "lin-work", name: "Restart nginx" });
    holdUnsaved("editor-2", { vaultId: "lin-home", name: "NAS notes" });
    render(<LockVaultWarning />);
    let done: Promise<boolean> = Promise.resolve(true);
    act(() => void (done = confirmVaultLock("lin-work", "Work")));
    await waitFor(() => expect(dialog()).not.toBeNull());
    const text = dialog()!.textContent ?? "";
    expect(text).toContain("Lock Work?");
    expect(text).toContain("1 article in this vault has unsaved changes.");
    expect(text).toContain("Restart nginx");
    expect(text).not.toContain("NAS notes");
    expect(text).toContain("If you lock it, those changes are lost.");
    expect(text).not.toContain("chat");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await done).toBe(false);
  });

  it("names chats and articles together, and goes ahead when the user says so", async () => {
    answers({ "lin-work": [{ chatId: "patch", sessions: [] }] });
    holdUnsaved("editor-1", { vaultId: "lin-home", name: "NAS notes" });
    render(<LockVaultWarning />);
    let done: Promise<boolean> = Promise.resolve(false);
    act(() => void (done = confirmLockAll(["lin-work", "lin-home"])));
    await waitFor(() => expect(dialog()).not.toBeNull());
    const text = dialog()!.textContent ?? "";
    expect(text).toContain("1 chat is using your vaults right now.");
    expect(text).toContain("1 article in your vaults has unsaved changes.");
    expect(text).toContain("If you lock them, those changes are lost.");
    fireEvent.click(screen.getByRole("button", { name: "Lock and pause 1 chat" }));
    expect(await done).toBe(true);
  });

  it("offers to lock and discard when only articles hold it back", async () => {
    answers([]);
    holdUnsaved("editor-1", { vaultId: "lin-work", name: "Restart nginx" });
    render(<LockVaultWarning />);
    let done: Promise<boolean> = Promise.resolve(false);
    act(() => void (done = confirmVaultLock("lin-work", "Work")));
    await waitFor(() => expect(dialog()).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Lock and discard changes" }));
    expect(await done).toBe(true);
  });
});
