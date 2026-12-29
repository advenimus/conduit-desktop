import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import PickerCredentialDetail from "../PickerCredentialDetail";
import { dto } from "./fixtures";

const toastMocks = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast: toastMocks }));
const invoke = vi.hoisted(() => vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => true));
vi.mock("../../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));
const totp = vi.hoisted(() => ({ value: null as null | { code: string; remainingSeconds: number; period: number }, asked: [] as unknown[] }));
vi.mock("../../../lib/entryTotp", () => ({
  useEntryTotp: (id: string | null, vaultId?: string | null) => {
    totp.asked.push([id, vaultId]);
    return id ? totp.value : null;
  },
}));

const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  totp.value = null;
  totp.asked = [];
  invoke.mockClear();
});

afterEach(() => {
  cleanup();
  writeText.mockReset();
  toastMocks.success.mockReset();
  toastMocks.error.mockReset();
});

describe("PickerCredentialDetail", () => {
  it("keeps the back button, now named, and the credential name", () => {
    const onBack = vi.fn();
    render(<PickerCredentialDetail credential={dto()} vaultId="lin-A" onBack={onBack} />);
    expect(screen.getByText("Domain Admin")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("lists the fields in order with saved secrets masked and no way to show them", () => {
    render(<PickerCredentialDetail credential={dto({ has_private_key: true })} vaultId="lin-A" onBack={vi.fn()} />);
    const labels = [...document.querySelectorAll(".text-meta")].map((el) => el.textContent);
    expect(labels).toEqual(["Username", "Password", "Domain", "Private key"]);
    expect(screen.getAllByText("••••••••••••")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Show" })).toBeNull();
  });

  it("copies a username itself and confirms with a toast and a success check", async () => {
    render(<PickerCredentialDetail credential={dto()} vaultId="lin-A" onBack={vi.fn()} />);
    const copies = screen.getAllByRole("button", { name: "Copy" });
    expect(copies).toHaveLength(3);
    await act(async () => {
      fireEvent.click(copies[0]);
    });
    expect(writeText).toHaveBeenCalledWith("admin");
    expect(toastMocks.success).toHaveBeenCalledWith("Username copied");
    expect(screen.getAllByRole("button", { name: "Copy" })[0]).toHaveClass("text-success");
  });

  it("has the main process copy a saved password, in the vault the picker listed", async () => {
    render(<PickerCredentialDetail credential={dto()} vaultId="lin-A" onBack={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Copy" })[1]);
    });
    expect(invoke).toHaveBeenCalledWith("entry_copy_field", { id: "c1", field: "password", vaultId: "lin-A" });
    expect(writeText).not.toHaveBeenCalled();
    expect(toastMocks.success).toHaveBeenCalledWith("Password copied");
  });

  it("reports a failed copy with an error toast", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    render(<PickerCredentialDetail credential={dto()} vaultId="lin-A" onBack={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getAllByRole("button", { name: "Copy" })[0]);
    });
    expect(toastMocks.error).toHaveBeenCalledWith("Failed to copy to clipboard");
  });

  it("shows the current one-time password from the main process, split in two with its countdown", () => {
    totp.value = { code: "287082", remainingSeconds: 12, period: 30 };
    render(<PickerCredentialDetail credential={dto({ has_password: false, has_totp: true })} vaultId="lin-A" onBack={vi.fn()} />);
    expect(totp.asked).toContainEqual(["c1", "lin-A"]);
    expect(screen.getByText("TOTP Code")).toBeInTheDocument();
    expect(screen.getByText("287 082").closest(".font-mono")).not.toBeNull();
    expect(screen.getByRole("timer", { name: "Time left for this code" })).toHaveTextContent("12s");
  });

  it("says so when there is nothing to show", () => {
    render(<PickerCredentialDetail credential={dto({ username: null, has_password: false, domain: null })} vaultId="lin-A" onBack={vi.fn()} />);
    expect(screen.getByText("No fields to display")).toBeInTheDocument();
  });
});
