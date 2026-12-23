import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ROW = { id: "h1", entry_id: "e1", username: "old-user", has_password: true, changed_at: "2026-01-02T03:04:05Z", changed_by: "a@b.c" };
const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));

const { default: PasswordHistoryDialog } = await import("../PasswordHistoryDialog");
const { useVaultStore } = await import("../../../stores/vaultStore");

beforeEach(() => {
  invoke.mockReset().mockImplementation(async (cmd: string) => {
    if (cmd === "password_history_list") return [ROW];
    if (cmd === "password_history_copy") return true;
    return null;
  });
  act(() => useVaultStore.setState({ openVaults: [{ id: "lin-A", kind: "personal", name: null, teamId: null, unlocked: true, lockedReason: null }], activeVaultId: "lin-A", vaultType: "personal" } as never));
});

describe("password history", () => {
  it("shows when, who and the old username, with the password hidden and no way to show it", async () => {
    render(<PasswordHistoryDialog entryId="e1" entryName="web" onClose={() => undefined} />);
    await screen.findByText("old-user");
    expect(screen.getByText("Changed by a@b.c")).toBeInTheDocument();
    expect(screen.queryByTitle("Show password")).toBeNull();
  });

  it("copies an old password in the main process", async () => {
    render(<PasswordHistoryDialog entryId="e1" entryName="web" onClose={() => undefined} />);
    fireEvent.click(await screen.findByTitle("Copy password"));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("password_history_copy", { id: "h1", vaultId: "lin-A" }));
  });

  it("restores an old password through the main process after the user confirms", async () => {
    render(<PasswordHistoryDialog entryId="e1" entryName="web" onClose={() => undefined} />);
    fireEvent.click(await screen.findByTitle("Restore this password"));
    expect(invoke).not.toHaveBeenCalledWith("password_history_restore", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("password_history_restore", { id: "h1", vaultId: "lin-A" }));
  });
});
