import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import AutoUnlockSetting from "../tabs/AutoUnlockSetting";
import { useVaultStore } from "../../../stores/vaultStore";
import type { StartupStatus } from "../../../stores/startupVaultStore";
import type { SettingsVault } from "../vaults/settingsVault";

const WORK = "/v/Work.conduit";
const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();
const nextTask = () => act(() => new Promise<void>((r) => setTimeout(r, 5)));
let current: StartupStatus;

function status(over: Partial<StartupStatus> = {}): StartupStatus {
  return { platform: "linux", store: { usable: true, reason: "ok", storeName: "system keyring" }, startupVaults: null, savedPaths: [], onVaultIds: [], ...over };
}

const WORK_VAULT: SettingsVault = { id: "L", kind: "personal", name: "Work", path: WORK, unlocked: true };

function renderTab(vault: SettingsVault = WORK_VAULT) {
  return render(<AutoUnlockSetting vault={vault} />);
}

beforeEach(() => {
  current = status();
  invoke.mockImplementation(async (channel) => {
    if (channel === "auto_unlock_status" || channel === "auto_unlock_disable") return current;
    return false;
  });
  // The warning dialog follows the vault in front, which Settings brings forward when a vault is picked.
  useVaultStore.setState({
    currentVaultPath: WORK,
    openVaults: [{ id: "L", kind: "personal", name: null, teamId: null, path: WORK, unlocked: true, lockedReason: null }],
    activeVaultId: "L",
  });
  window.electron = { platform: "linux", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
});

const autoSwitch = () => screen.queryByRole("switch", { name: "Unlock automatically at startup" });

describe("Settings > Security > Automatic Unlock (docs/AUTO_UNLOCK.md 2.5)", () => {
  it("is off for the picked vault, with the hint naming it", async () => {
    renderTab();
    await nextTask();
    expect([...document.querySelectorAll("h2, h3")]).toEqual([]);
    expect(screen.getByText("Unlock automatically at startup")).toBeInTheDocument();
    expect(autoSwitch()).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("Open Work without the master password when Conduit starts.")).toBeInTheDocument();
  });

  it("switching on opens the warning with the password proof; the switch stays off", async () => {
    renderTab();
    await nextTask();
    fireEvent.click(autoSwitch() as HTMLElement);
    expect(screen.getByRole("heading", { name: "Unlock Work automatically?" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Enter master password")).toBeInTheDocument();
    expect(autoSwitch()).toHaveAttribute("aria-checked", "false");
  });

  it("on: the short warning and the store line; switching off acts at once", async () => {
    current = status({ startupVaults: [{ kind: "personal", path: WORK, lineageId: "L" }], savedPaths: [WORK], onVaultIds: ["L"] });
    renderTab();
    await nextTask();
    expect(screen.getByText(/Locking still asks for the password/)).toBeInTheDocument();
    expect(screen.getByText("Your master password is kept in the system keyring on this computer.")).toBeInTheDocument();
    fireEvent.click(autoSwitch() as HTMLElement);
    await nextTask();
    expect(invoke).toHaveBeenCalledWith("auto_unlock_disable", { vaultPath: WORK });
  });

  it("another vault that has it on keeps it: turning it on here moves nothing", async () => {
    current = status({ savedPaths: ["/v/Home.conduit"] });
    renderTab();
    await nextTask();
    expect(screen.getByText("Open Work without the master password when Conduit starts.")).toBeInTheDocument();
    expect(screen.queryByText(/Turning this on moves it/)).toBeNull();
  });

  it("turns on for the vault picked, not the one in front: the vault named is Home when Home is picked", async () => {
    current = status({ startupVaults: [{ kind: "personal", path: WORK, lineageId: "L" }], savedPaths: [WORK], onVaultIds: ["L"] });
    renderTab({ id: "H", kind: "personal", name: "Home", path: "/v/Home.conduit", unlocked: true });
    await nextTask();
    expect(autoSwitch()).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("Open Home without the master password when Conduit starts.")).toBeInTheDocument();
  });

  it("a weak Linux keyring gets the notice with the open-lock icon, and no switch", async () => {
    current = status({ store: { usable: false, reason: "weak", storeName: "system keyring" } });
    renderTab();
    await nextTask();
    expect(screen.getByText(/needs a system keyring, such as GNOME Keyring or KWallet/)).toBeInTheDocument();
    expect(autoSwitch()).toBeNull();
  });

  it("a key store that gave no key at this start gets the notice that says to open Conduit again, and no switch", async () => {
    current = status({ store: { usable: false, reason: "no-key", storeName: "system keychain" } });
    renderTab();
    await nextTask();
    expect(screen.getByText(/got no key from the system keychain at this start.*Quit Conduit and open it again/)).toBeInTheDocument();
    expect(autoSwitch()).toBeNull();
  });

  it("a team vault gets the personal-vaults notice and a Turn off link when a personal vault has it", async () => {
    current = status({ savedPaths: ["/v/Home.conduit"] });
    renderTab({ id: "tv-1", kind: "team", name: "Clinic", path: null, unlocked: true });
    await nextTask();
    expect(screen.getByText(/Automatic unlock is for personal vaults/)).toBeInTheDocument();
    expect(screen.getByText(/Home unlocks automatically on this computer/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Turn off" })).toBeInTheDocument();
  });
});
