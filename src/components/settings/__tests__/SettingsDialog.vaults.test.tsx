import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import type { Settings } from "../SettingsHelpers";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({ invoke }));

const page = vi.hoisted(() => (name: string) => ({
  default: function Page({ vault }: { vault: { name: string } | null }) {
    // Stands in for a row's own state, such as Quick Unlock's last error.
    const [note, setNote] = useState<string | null>(null);
    return (
      <>
        <p data-testid={`${name}-page`}>{vault ? `${name} of ${vault.name}` : `${name} of none`}</p>
        <button onClick={() => setNote(`error on ${vault?.name}`)}>{`fail ${name}`}</button>
        {note && <p data-testid={`${name}-note`}>{note}</p>}
      </>
    );
  },
}));
vi.mock("../tabs/SecurityTab", () => page("security"));
vi.mock("../tabs/BackupTab", () => page("backup"));
vi.mock("../tabs/SyncTab", () => page("sync"));
vi.mock("../tabs/VaultsTab", () => ({ default: () => <p>all vaults body</p> }));
vi.mock("../tabs/GeneralTab", () => ({ default: () => <p>general body</p> }));
vi.mock("../SettingsNav", () => ({
  default: ({ onTabChange }: { onTabChange: (tab: string) => void }) => (
    <nav>
      {["general", "vaults", "security", "backup", "sync"].map((tab) => (
        <button key={tab} onClick={() => onTabChange(tab)}>{`nav ${tab}`}</button>
      ))}
    </nav>
  ),
}));

import SettingsDialog from "../SettingsDialog";
import { useVaultStore } from "../../../stores/vaultStore";
import type { OpenVaultView } from "../../../stores/open-vault-list";

const WORK: OpenVaultView = { id: "L-work", kind: "personal", name: null, teamId: null, path: "/v/Work.conduit", displayName: "Work", unlocked: true, lockedReason: null };
const HOME: OpenVaultView = { id: "L-home", kind: "personal", name: null, teamId: null, path: "/v/Home.conduit", displayName: "Home", unlocked: true, lockedReason: null };
const CLINIC: OpenVaultView = { id: "tv-clinic", kind: "team", name: "Birchwood Clinic", teamId: "t1", displayName: "Birchwood Clinic", unlocked: true, lockedReason: null };

const STORED = { theme: "dark", color_scheme: "modern", icon_pack: "lucide", ui_scale: 1, session_defaults_rdp: { displayScale: 1 } } as unknown as Settings;

const picker = () => screen.queryByLabelText("Vault") as HTMLSelectElement | null;
let activateVault: ReturnType<typeof vi.fn>;
const originalActivate = useVaultStore.getState().activateVault;

async function renderOn(tab: string, initialVaultId?: string) {
  render(<SettingsDialog onClose={vi.fn()} initialTab={tab as never} initialVaultId={initialVaultId} />);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("settings_get"));
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string) => (channel === "settings_get" ? { ...STORED } : null));
  activateVault = vi.fn(async (id: string) => useVaultStore.setState({ activeVaultId: id }));
  useVaultStore.setState({ openVaults: [WORK, HOME, CLINIC], activeVaultId: "L-work", activateVault } as never);
});

afterEach(() => {
  cleanup();
  useVaultStore.setState({ activateVault: originalActivate });
});

describe("Settings pages that act on one vault show the vault picker", () => {
  it.each(["security", "backup", "sync"])("%s shows the picker above its page, listing the open vaults", async (tab) => {
    await renderOn(tab);
    expect(picker()).not.toBeNull();
    expect([...picker()!.options].map((o) => o.textContent)).toEqual(["Work", "Home", "Birchwood Clinic (team)"]);
    expect(screen.getByTestId(`${tab}-page`).textContent).toBe(`${tab} of Work`);
  });

  it.each(["general", "vaults"])("%s has no picker: it is not about one vault", async (tab) => {
    await renderOn(tab);
    expect(picker()).toBeNull();
  });

  it("starts on the vault Settings was opened for, and brings it to front", async () => {
    await renderOn("security", "L-home");
    expect(picker()!.value).toBe("L-home");
    expect(screen.getByTestId("security-page").textContent).toBe("security of Home");
    await waitFor(() => expect(activateVault).toHaveBeenCalledWith("L-home"));
  });

  it("starts on the vault the user is working in when none was asked for", async () => {
    useVaultStore.setState({ activeVaultId: "L-home" });
    await renderOn("backup");
    expect(picker()!.value).toBe("L-home");
    expect(activateVault).not.toHaveBeenCalled();
  });

  it("starts on the first open vault when the asked-for vault is not open", async () => {
    useVaultStore.setState({ activeVaultId: null });
    await renderOn("backup", "gone");
    expect(picker()!.value).toBe("L-work");
  });

  it("picking another vault shows it on the page and calls activateVault with it", async () => {
    await renderOn("backup");
    expect(activateVault).not.toHaveBeenCalled();
    fireEvent.change(picker()!, { target: { value: "tv-clinic" } });
    expect(screen.getByTestId("backup-page").textContent).toBe("backup of Birchwood Clinic");
    await waitFor(() => expect(activateVault).toHaveBeenCalledWith("tv-clinic"));
  });

  it("keeps the pick when the user moves between the Vaults pages", async () => {
    await renderOn("security");
    fireEvent.change(picker()!, { target: { value: "L-home" } });
    fireEvent.click(screen.getByText("nav sync"));
    expect(picker()!.value).toBe("L-home");
    expect(screen.getByTestId("sync-page").textContent).toBe("sync of Home");
  });

  it.each(["security", "backup", "sync"])("%s starts fresh for each vault picked: no row keeps the last vault's state", async (tab) => {
    await renderOn(tab);
    fireEvent.click(screen.getByText(`fail ${tab}`));
    expect(screen.getByTestId(`${tab}-note`).textContent).toBe("error on Work");
    fireEvent.change(picker()!, { target: { value: "L-home" } });
    expect(screen.getByTestId(`${tab}-page`).textContent).toBe(`${tab} of Home`);
    expect(screen.queryByTestId(`${tab}-note`)).toBeNull();
  });

  it("with no vault open, says so instead of a picker", async () => {
    useVaultStore.setState({ openVaults: [], activeVaultId: null });
    await renderOn("security");
    expect(picker()).toBeNull();
    expect(screen.getByText("No vault is open. Open a vault to change its settings.")).toBeInTheDocument();
    expect(screen.getByTestId("security-page").textContent).toBe("security of none");
  });

  it("Security is a page with nothing to save: one Done button", async () => {
    await renderOn("security");
    const footer = (screen.getByRole("dialog").lastElementChild as HTMLElement).querySelectorAll("button");
    expect([...footer].map((b) => b.textContent)).toEqual(["Done"]);
  });
});
