import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import VaultsTab from "../VaultsTab";
import { useTrustStore, type TrustedVault } from "../../../../stores/trustStore";
import { useVaultStore } from "../../../../stores/vaultStore";
import { useTeamStore } from "../../../../stores/teamStore";
import { toast } from "../../../common/Toast";
import type { Settings } from "../../SettingsHelpers";

vi.mock("../../../common/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 5)));

const WORK: TrustedVault = { vaultId: "L-work", kind: "personal", path: "/v/Work.conduit", grantedAt: Date.UTC(2026, 10, 1), accountId: null, usedAt: Date.UTC(2026, 10, 20) };
const HOME: TrustedVault = { vaultId: "L-home", kind: "personal", path: "/v/Home.conduit", grantedAt: Date.UTC(2026, 10, 2), accountId: null, usedAt: null };
const CLINIC: TrustedVault = { vaultId: "tv-clinic", kind: "team", path: null, grantedAt: Date.UTC(2026, 10, 3), accountId: "u1", usedAt: null };

let listed: TrustedVault[] = [];

async function renderTab(settings: Partial<Settings> = { vault_idle_lock_minutes: 0 }) {
  const setSettings = vi.fn();
  render(<VaultsTab settings={settings as Settings} setSettings={setSettings} onClose={vi.fn()} />);
  await settle();
  return { setSettings };
}

beforeEach(() => {
  listed = [];
  invoke.mockImplementation(async (channel, args) => {
    if (channel === "vault_trust_list") return listed;
    if (channel === "vault_trust_remove") return listed.filter((t) => t.vaultId !== (args as { vaultId: string }).vaultId);
    return null;
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
  useTrustStore.setState({ trusted: [], teamAllowed: [], asking: null });
  useVaultStore.setState({ openVaults: [] });
  useTeamStore.setState({ teamVaults: [] } as never);
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
});

describe("Settings > Vaults > All vaults", () => {
  it("holds Auto-lock for every vault, labelled Lock vaults when idle", async () => {
    const { setSettings } = await renderTab({ vault_idle_lock_minutes: 5 });
    expect(screen.getByText("Auto-lock")).toBeInTheDocument();
    const select = screen.getByRole("combobox", { name: "Lock vaults when idle" });
    expect(screen.getByText("Trusted vaults stay unlocked.")).toBeInTheDocument();
    expect(screen.getByText("Or when the screen locks. Connections close.")).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "0" } });
    expect(setSettings).toHaveBeenCalledTimes(1);
  });

  it("keeps the idle select's accessible name for the harness (B28) and shows an unlisted stored value as Custom", async () => {
    await renderTab({ vault_idle_lock_minutes: 7 });
    const select = document.querySelector<HTMLSelectElement>('select[aria-label="Lock vaults when idle"]')!;
    expect(select.value).toBe("7");
    expect(screen.getByRole("option", { name: "Custom (7 min)" })).toBeInTheDocument();
  });

  it("says no vault is trusted when the list is empty", async () => {
    await renderTab();
    expect(screen.getByText("Trusted vaults")).toBeInTheDocument();
    expect(screen.getByText("No vault is trusted on this computer")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop trusting" })).toBeNull();
  });

  it("lists each trusted vault by name, with when it was trusted and last used", async () => {
    listed = [WORK, HOME, CLINIC];
    useVaultStore.setState({ openVaults: [{ id: "L-work", kind: "personal", name: null, teamId: null, path: "/v/Work.conduit", displayName: "Work lab", unlocked: true, lockedReason: null }] });
    useTeamStore.setState({ teamVaults: [{ id: "tv-clinic", name: "Birchwood Clinic" }] } as never);
    await renderTab();
    const list = document.querySelector<HTMLElement>("[data-cv-trusted-vaults]")!;
    expect(invoke).toHaveBeenCalledWith("vault_trust_list", undefined);
    const rows = [...list.querySelectorAll("[data-cv-trusted-vault]")].map((row) => row.textContent);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/^Work lab/);
    expect(rows[0]).toMatch(/Last used by an agent/);
    expect(rows[1]).toMatch(/^Home/);
    expect(rows[1]).toMatch(/No agent has used it yet/);
    expect(rows[2]).toMatch(/^Birchwood Clinic \(team\)/);
  });

  it("Stop trusting asks main to remove that vault's trust and says so", async () => {
    listed = [WORK, HOME];
    await renderTab();
    const homeRow = document.querySelector<HTMLElement>('[data-cv-trusted-vault="L-home"]')!;
    await act(async () => {
      fireEvent.click(within(homeRow).getByRole("button", { name: "Stop trusting" }));
    });
    expect(invoke).toHaveBeenCalledWith("vault_trust_remove", { vaultId: "L-home" });
    expect(invoke).not.toHaveBeenCalledWith("vault_trust_remove", { vaultId: "L-work" });
    expect(toast.success).toHaveBeenCalledWith("Home is no longer trusted", "Agents must ask you to unlock it again.");
    expect(screen.queryByText(/^Home/)).toBeNull();
    expect(screen.getByText(/^Work/)).toBeInTheDocument();
  });

  it("shows an error toast when removing trust fails, and keeps the row", async () => {
    listed = [WORK];
    invoke.mockImplementation(async (channel) => {
      if (channel === "vault_trust_list") return listed;
      if (channel === "vault_trust_remove") throw new Error("main said no");
      return null;
    });
    await renderTab();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Stop trusting" }));
    });
    expect(toast.error).toHaveBeenCalledWith("Could not stop trusting Work", "main said no");
    expect(screen.getByRole("button", { name: "Stop trusting" })).toBeInTheDocument();
  });
});
