import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import AutoUnlockWarningDialog, { replacementLine } from "../AutoUnlockWarningDialog";
import { useVaultStore } from "../../../stores/vaultStore";
import { useStartupVaultStore, type StartupStatus } from "../../../stores/startupVaultStore";
import { useAuthStore } from "../../../stores/authStore";
import { AUTO_UNLOCK_WARNING, PROOF_EXPIRED_MESSAGE } from "../../../lib/startup-vault-copy";

const toasts = vi.hoisted(() => [] as { type: string; title: string }[]);
vi.mock("../../common/Toast", () => {
  const add = (type: string) => (title: string) => {
    toasts.push({ type, title });
    return "id";
  };
  return { toast: { success: add("success"), info: add("info"), warning: add("warning"), error: add("error"), dismiss: vi.fn(), update: vi.fn() } };
});

const VAULT = "/v/Work.conduit";
const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();
const nextTask = () => act(() => new Promise<void>((r) => setTimeout(r, 5)));

function status(over: Partial<StartupStatus> = {}): StartupStatus {
  return { platform: "darwin", store: { usable: true, reason: "ok", storeName: "system keychain" }, startupVaults: null, savedPaths: [], onVaultIds: [], ...over };
}

beforeEach(() => {
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  useVaultStore.setState({
    currentVaultPath: VAULT,
    biometricAvailable: false,
    biometricEnabled: false,
    openVaults: [{ id: "W", kind: "personal", name: null, teamId: null, path: VAULT, unlocked: true, lockedReason: null }],
    activeVaultId: "W",
  });
  useStartupVaultStore.setState({ status: status() });
  useAuthStore.setState({ isTeamMember: false });
  toasts.length = 0;
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
});

describe("AutoUnlockWarningDialog (docs/AUTO_UNLOCK.md 2.2)", () => {
  it("shows the exact warning, the store and the replacement line", () => {
    render(<AutoUnlockWarningDialog mode="after-unlock" onClose={vi.fn()} />);
    expect(screen.getByRole("heading", { name: "Unlock Work automatically?" })).toBeInTheDocument();
    expect(screen.getByText(AUTO_UNLOCK_WARNING)).toBeInTheDocument();
    expect(screen.getByText(/keep the master password for Work.conduit in the system keychain/)).toBeInTheDocument();
    expect(screen.getByText("Conduit will open Work at startup.")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Enter master password")).toBeNull();
  });

  it("has a replacement line for every prior choice, and none for a vault that opens at start already", () => {
    const base = { currentPath: VAULT, name: "Work", usesTeamVaults: false };
    expect(replacementLine({ ...base, startup: null, usesTeamVaults: true })).toBe("Conduit will open Work instead of your last team vault.");
    expect(replacementLine({ ...base, startup: [] })).toBe("Conduit will open Work at startup.");
    expect(replacementLine({ ...base, startup: null })).toBe("Conduit will open Work at startup.");
    expect(replacementLine({ ...base, startup: [{ kind: "personal", path: "/v/Home.conduit", lineageId: null }] })).toBe("Conduit will also open Work when it starts.");
    expect(replacementLine({ ...base, startup: [{ kind: "team", teamVaultId: "t" }] })).toBe("Conduit will also open Work when it starts.");
    expect(replacementLine({ ...base, startup: [{ kind: "team", teamVaultId: "t" }, { kind: "personal", path: VAULT, lineageId: "L" }] })).toBeNull();
  });

  it("from Settings needs the password, and a wrong one shows the message", async () => {
    invoke.mockRejectedValue(new Error("That password didn't work."));
    const onClose = vi.fn();
    render(<AutoUnlockWarningDialog mode="settings" onClose={onClose} />);
    const turnOn = screen.getByRole("button", { name: "Turn on" });
    expect(turnOn).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText("Enter master password"), { target: { value: "nope" } });
    fireEvent.click(turnOn);
    await nextTask();
    expect(invoke).toHaveBeenCalledWith("auto_unlock_enable", { vaultId: "W", proof: { kind: "password", password: "nope" } });
    expect(document.querySelector("[data-cv-error]")).toHaveTextContent("That password didn't work.");
    expect(screen.getByPlaceholderText("Enter master password")).toHaveAccessibleDescription("That password didn't work.");
    expect(screen.getByPlaceholderText("Enter master password")).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("offers Use Touch ID instead only on a Mac with Touch ID", () => {
    render(<AutoUnlockWarningDialog mode="after-unlock" onClose={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Use Touch ID instead" })).toBeNull();
    cleanup();
    useVaultStore.setState({ biometricAvailable: true });
    render(<AutoUnlockWarningDialog mode="after-unlock" onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Use Touch ID instead" })).toBeInTheDocument();
    cleanup();
    useStartupVaultStore.setState({ status: status({ platform: "win32" }) });
    render(<AutoUnlockWarningDialog mode="after-unlock" onClose={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Use Touch ID instead" })).toBeNull();
  });

  it("Escape acts as Cancel", () => {
    const onClose = vi.fn();
    render(<AutoUnlockWarningDialog mode="after-unlock" onClose={onClose} />);
    fireEvent.keyDown(document.querySelector("[data-dialog-content]") as HTMLElement, { key: "Escape" });
    expect(onClose).toHaveBeenCalledWith(false);
  });

  it("after the unlock proof runs out, asks for the password in place instead of a dead end", async () => {
    invoke.mockRejectedValueOnce(new Error(PROOF_EXPIRED_MESSAGE)).mockResolvedValueOnce(status({ savedPaths: [VAULT], onVaultIds: ["W"] }));
    const onClose = vi.fn();
    render(<AutoUnlockWarningDialog mode="after-unlock" onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await nextTask();
    expect(invoke).toHaveBeenCalledWith("auto_unlock_enable", { vaultId: "W", proof: { kind: "recent-unlock" } });
    expect(document.querySelector("[data-cv-error]")).toBeNull();
    expect(screen.getByText(/Enter your master password to turn this on/)).toBeInTheDocument();
    const turnOn = screen.getByRole("button", { name: "Turn on" });
    expect(turnOn).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText("Enter master password"), { target: { value: "pw" } });
    fireEvent.click(turnOn);
    await nextTask();
    expect(invoke).toHaveBeenLastCalledWith("auto_unlock_enable", { vaultId: "W", proof: { kind: "password", password: "pw" } });
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it("another error in after-unlock mode stays an error", async () => {
    invoke.mockRejectedValueOnce(new Error("Conduit couldn't save the unlock. Try again."));
    render(<AutoUnlockWarningDialog mode="after-unlock" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await nextTask();
    expect(document.querySelector("[data-cv-error]")).toHaveTextContent("Try again.");
    expect(screen.queryByPlaceholderText("Enter master password")).toBeNull();
  });

  it("another vault with a saved unlock keeps it: the line says both open, and Turn on says only that it is on", async () => {
    const home = "/v/Home.conduit";
    useStartupVaultStore.setState({ status: status({ startupVaults: [{ kind: "personal", path: home, lineageId: "H" }], savedPaths: [home] }) });
    invoke.mockResolvedValueOnce(status({ startupVaults: [{ kind: "personal", path: home, lineageId: "H" }, { kind: "personal", path: VAULT, lineageId: "W" }], savedPaths: [home, VAULT], onVaultIds: ["W"] }));
    render(<AutoUnlockWarningDialog mode="after-unlock" onClose={vi.fn()} />);
    expect(screen.getByText("Conduit will also open Work when it starts.")).toBeInTheDocument();
    expect(screen.queryByText(/will stop unlocking automatically/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await nextTask();
    expect(toasts).toEqual([{ type: "success", title: "Automatic unlock is on" }]);
  });

  it("Use Touch ID instead adds this vault to the startup vaults and leaves the other vault's saved unlock", async () => {
    const home = "/v/Home.conduit";
    useVaultStore.setState({ biometricAvailable: true, biometricEnabled: true });
    useStartupVaultStore.setState({ status: status({ startupVaults: [{ kind: "personal", path: home, lineageId: "H" }], savedPaths: [home] }) });
    invoke.mockResolvedValueOnce(status({ startupVaults: [{ kind: "personal", path: home, lineageId: "H" }, { kind: "personal", path: VAULT, lineageId: "W" }] }));
    render(<AutoUnlockWarningDialog mode="after-unlock" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Use Touch ID instead" }));
    await nextTask();
    expect(invoke).toHaveBeenCalledWith("startup_vault_add", { kind: "personal", path: VAULT });
    expect(toasts.map((t) => t.title)).toEqual(["Work opens at startup"]);
  });

  it("names no other vault when this vault is the one saved", () => {
    useStartupVaultStore.setState({ status: status({ startupVaults: [{ kind: "personal", path: VAULT, lineageId: "W" }], savedPaths: [VAULT] }) });
    render(<AutoUnlockWarningDialog mode="settings" onClose={vi.fn()} />);
    expect(screen.queryByText(/will stop unlocking automatically/)).toBeNull();
  });
});
