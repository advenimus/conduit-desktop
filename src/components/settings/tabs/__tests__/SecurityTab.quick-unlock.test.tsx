import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import SecurityTab from "../SecurityTab";
import { quickUnlockCopy } from "../../../../lib/biometric-copy";
import { useVaultStore } from "../../../../stores/vaultStore";
import { useTrustStore } from "../../../../stores/trustStore";
import type { SettingsVault } from "../../vaults/settingsVault";

vi.mock("../AutoUnlockSetting", () => ({ default: ({ vault }: { vault: SettingsVault }) => <div data-testid="auto-unlock">{vault.name}</div> }));
vi.mock("../EncryptNotesSetting", () => ({ default: ({ vault }: { vault: SettingsVault }) => <div data-testid="encrypt-notes">{vault.name}</div> }));
vi.mock("../../../common/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 5)));

const WORK: SettingsVault = { id: "L-work", kind: "personal", name: "Work", path: "/v/Work.conduit", unlocked: true };
const HOME: SettingsVault = { id: "L-home", kind: "personal", name: "Home", path: "/v/Home.conduit", unlocked: true };
const CLINIC: SettingsVault = { id: "tv-clinic", kind: "team", name: "Clinic", path: null, unlocked: true };

let available = true;
let enabledPaths: string[] = [];

function onPlatform(platform: NodeJS.Platform) {
  window.electron = { platform, invoke, send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
}

async function renderTab(vault: SettingsVault | null = WORK) {
  const view = render(<SecurityTab vault={vault} />);
  await settle();
  return view;
}

beforeEach(() => {
  available = true;
  enabledPaths = [];
  invoke.mockImplementation(async (channel, args) => {
    if (channel === "biometric_available") return available;
    if (channel === "biometric_enabled") return enabledPaths.includes((args as { vaultPath: string }).vaultPath);
    if (channel === "vault_trust_remove") return [];
    return undefined;
  });
  useVaultStore.setState({ checkBiometric: vi.fn(async () => undefined) });
  useTrustStore.setState({ trusted: [], teamAllowed: [], asking: null });
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
});

describe("Quick Unlock in Settings, Security", () => {
  it("offers Windows Hello on Windows", async () => {
    onPlatform("win32");
    await renderTab();
    expect(screen.getByRole("switch", { name: "Quick Unlock" })).toBeTruthy();
    expect(screen.getByText("Use Windows Hello to unlock this vault.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Touch ID|Apple Watch|keychain/);
  });

  it("says when Windows Hello is not available on Windows", async () => {
    onPlatform("win32");
    available = false;
    await renderTab();
    expect(screen.getByText("Windows Hello is not available on this computer.")).toBeTruthy();
  });

  it("keeps the Touch ID words on macOS", async () => {
    onPlatform("darwin");
    await renderTab();
    const { disabledHint } = quickUnlockCopy("darwin")!;
    expect(disabledHint).toMatch(/^Use Touch ID or Apple Watch to unlock this vault\./);
    expect(screen.getByText(disabledHint)).toBeTruthy();
  });

  it("has no Quick Unlock on Linux", async () => {
    onPlatform("linux");
    await renderTab();
    expect(screen.queryByRole("switch", { name: "Quick Unlock" })).toBeNull();
  });
});

describe("Settings > Security acts on the vault picked", () => {
  beforeEach(() => onPlatform("darwin"));

  it("reads Quick Unlock by the picked vault's file, so another vault's setting never shows here", async () => {
    enabledPaths = [HOME.path!];
    const view = await renderTab(WORK);
    expect(invoke).toHaveBeenCalledWith("biometric_enabled", { vaultPath: "/v/Work.conduit" });
    expect(screen.getByRole("switch", { name: "Quick Unlock" })).toHaveAttribute("aria-checked", "false");
    view.rerender(<SecurityTab vault={HOME} />);
    await settle();
    expect(invoke).toHaveBeenCalledWith("biometric_enabled", { vaultPath: "/v/Home.conduit" });
    expect(screen.getByRole("switch", { name: "Quick Unlock" })).toHaveAttribute("aria-checked", "true");
  });

  it("turns Quick Unlock on by the vault's id and off by its file", async () => {
    await renderTab(WORK);
    fireEvent.click(screen.getByRole("switch", { name: "Quick Unlock" }));
    await settle();
    expect(invoke).toHaveBeenCalledWith("biometric_enable", { vaultId: "L-work" });
    enabledPaths = [WORK.path!];
    cleanup();
    await renderTab(WORK);
    fireEvent.click(screen.getByRole("switch", { name: "Quick Unlock" }));
    await settle();
    expect(invoke).toHaveBeenCalledWith("biometric_disable", { vaultPath: "/v/Work.conduit" });
  });

  it("a team vault has no Quick Unlock switch and says why", async () => {
    await renderTab(CLINIC);
    expect(screen.queryByRole("switch", { name: "Quick Unlock" })).toBeNull();
    expect(screen.getByText(/Quick Unlock is for personal vaults/)).toBeTruthy();
  });

  it("a vault that is not unlocked asks to unlock it, and offers no secrets conversion", async () => {
    await renderTab({ ...WORK, unlocked: false });
    expect(screen.getByText("Unlock Work to change Quick Unlock.")).toBeTruthy();
    expect(screen.queryByTestId("encrypt-notes")).toBeNull();
  });

  it("hands the picked vault to Automatic Unlock and the secrets conversion", async () => {
    await renderTab(HOME);
    expect(screen.getByTestId("auto-unlock").textContent).toBe("Home");
    expect(screen.getByTestId("encrypt-notes").textContent).toBe("Home");
  });

  it("shows nothing with no vault open", async () => {
    const { container } = await renderTab(null);
    expect(container.textContent).toBe("");
  });

  it("has no Auto-lock setting: that is on All vaults", async () => {
    await renderTab();
    expect(screen.queryByText("Auto-lock")).toBeNull();
    expect(screen.queryByText("Lock vaults when idle")).toBeNull();
  });
});

describe("Settings > Security > Agents", () => {
  beforeEach(() => onPlatform("darwin"));

  it("a vault agents must ask about offers Trust..., which asks about this vault", async () => {
    await renderTab(WORK);
    expect(screen.getByText("Agents ask first")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Trust..." }));
    expect(useTrustStore.getState().asking).toEqual({ vaultId: "L-work", name: "Work", kind: "personal" });
  });

  it("a trusted vault says so and Stop trusting removes the trust of this vault only", async () => {
    useTrustStore.setState({
      trusted: [
        { vaultId: "L-work", kind: "personal", path: WORK.path, grantedAt: 1, accountId: null, usedAt: null },
        { vaultId: "L-home", kind: "personal", path: HOME.path, grantedAt: 1, accountId: null, usedAt: null },
      ],
    });
    await renderTab(WORK);
    expect(screen.getByText("Trusted")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop trusting" }));
    await settle();
    expect(invoke).toHaveBeenCalledWith("vault_trust_remove", { vaultId: "L-work" });
  });

  it("a team vault whose admin has not allowed trust cannot be trusted from here", async () => {
    await renderTab(CLINIC);
    expect(screen.getByText("A team admin has not allowed agents to be trusted with this vault.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Trust..." })).toBeDisabled();
    cleanup();
    useTrustStore.setState({ teamAllowed: ["tv-clinic"] });
    await renderTab(CLINIC);
    expect(screen.getByRole("button", { name: "Trust..." })).toBeEnabled();
  });
});
