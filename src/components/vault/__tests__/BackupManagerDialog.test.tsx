import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVaultStore, type CloudBackupEntry } from "../../../stores/vaultStore";
import BackupManagerDialog from "../BackupManagerDialog";

const initialVaultState = useVaultStore.getState();

const backup = (name: string, size: number): CloudBackupEntry => ({
  name,
  path: `backups/${name}`,
  created_at: new Date().toISOString(),
  size,
  vaultId: "v1",
  vaultName: "Acme",
});

function show(state: { cloudBackups: CloudBackupEntry[]; loadingBackups?: boolean }) {
  useVaultStore.setState({ listCloudBackups: vi.fn(async () => {}), getCloudBackupRetention: vi.fn(async () => {}), loadingBackups: false, ...state });
  render(<BackupManagerDialog onClose={vi.fn()} />);
}

beforeEach(() => {
  (window as unknown as { electron: unknown }).electron = { invoke: vi.fn(async () => null), on: vi.fn(() => () => {}) };
});

afterEach(() => {
  cleanup();
  useVaultStore.setState(initialVaultState, true);
});

describe("BackupManagerDialog", () => {
  it("says what makes a backup when there is none, and does not ask for a vault", () => {
    show({ cloudBackups: [] });
    expect(screen.getByText("No backups yet")).toBeInTheDocument();
    expect(screen.getByText("Conduit saves a backup each time your vault syncs.")).toBeInTheDocument();
    expect(screen.queryByText("Choose a vault to see its backups")).toBeNull();
  });

  it("says it is loading only while there is nothing to show", () => {
    show({ cloudBackups: [], loadingBackups: true });
    expect(screen.getByText("Loading...")).toBeInTheDocument();
    act(() => useVaultStore.setState({ cloudBackups: [backup("a", 2048)], loadingBackups: true }));
    expect(screen.queryByText("Loading...")).toBeNull();
    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
  });

  it("asks for the master password in the row, and Cancel puts the row back", () => {
    show({ cloudBackups: [backup("a", 2048), backup("b", 4096)] });
    fireEvent.click(screen.getAllByRole("button", { name: "Restore" })[0]);
    expect(screen.getByPlaceholderText("Master password")).toHaveFocus();
    expect(screen.getAllByRole("button", { name: "Restore" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getAllByRole("button", { name: "Restore" })).toHaveLength(2);
  });
});
