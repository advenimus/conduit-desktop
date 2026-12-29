import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Pair = { hook: string };
type Helpers = {
  usesHook(scope: ParentNode | null, pair: Pair): boolean;
  pickOne(scope: ParentNode | null, pair: Pair): Element | null;
  pickAll(scope: ParentNode | null, pair: Pair): Element[];
  pickClosest(el: Element, scope: ParentNode, pair: Pair): Element | null;
};
// The harness is plain .mjs without type declarations.
const { SELECTORS: S, helpers: cv } = (await import("../../../../scripts/verify/lib/selectors.mjs" as string)) as {
  SELECTORS: Record<string, Pair>;
  helpers: Helpers;
};
const { clickToggleInPage } = (await import("../../../../scripts/verify/lib/backup-flows.mjs" as string)) as {
  clickToggleInPage(arg: { root: string; label: string }, helpers: Helpers & { S: Record<string, Pair> }): string;
};

const vault = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
}));
const auth = vi.hoisted(() => ({ state: { user: null as unknown, authMode: "local" } }));
const tier = vi.hoisted(() => ({ cloud: false }));

vi.mock("../../../stores/vaultStore", () => ({ useVaultStore: Object.assign(() => vault.state, { setState: vi.fn() }) }));
vi.mock("../../../stores/authStore", () => ({ useAuthStore: () => auth.state }));
vi.mock("../../../stores/aiStore", () => ({
  useAiStore: (select: (s: unknown) => unknown) => select({ tierCapabilities: { cloud_sync_enabled: tier.cloud } }),
}));
vi.mock("../../../lib/electron", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../../vault/BackupHistoryPanel", () => ({ default: () => null }));
vi.mock("../../vault/BackupManagerDialog", () => ({ default: () => null }));

import { useVaultStore } from "../../../stores/vaultStore";
import BackupTab from "../tabs/BackupTab";
import type { SettingsVault } from "../vaults/settingsVault";

const NORTHWIND: SettingsVault = { id: "L-north", kind: "personal", name: "Northwind Infrastructure", path: "/v/Northwind.conduit", unlocked: true };

const BACKUPS = [
  { name: "vault-2026-09-28.conduit.bak", fullPath: "/b/1", created_at: "2026-09-28T10:00:00Z", size: 2048 },
  { name: "vault-2026-09-27.conduit.bak", fullPath: "/b/2", created_at: "2026-09-27T10:00:00Z", size: 1024 },
];

function vaultState(enabled: boolean, cloudEnabled = false) {
  return {
    isUnlocked: true,
    cloudSyncState: { enabled: cloudEnabled, status: "disabled", lastSyncedAt: null, error: null },
    localBackupState: enabled
      ? { enabled: true, backupPath: "/backups", retentionDays: 30, status: "backed-up", lastBackedUpAt: "2026-09-28T10:00:00Z", error: null }
      : { enabled: false, backupPath: null, retentionDays: 30, status: "idle", lastBackedUpAt: null, error: null },
    localBackups: enabled ? BACKUPS : [],
    fetchCloudSyncState: vi.fn(),
    fetchLocalBackupState: vi.fn(),
    listLocalBackups: vi.fn(),
    setLocalBackupState: vi.fn(),
    enableLocalBackup: vi.fn(async () => {}),
    disableLocalBackup: vi.fn(async () => {}),
    localBackupNow: vi.fn(async () => {}),
    deleteLocalBackup: vi.fn(async () => {}),
    updateLocalBackupSettings: vi.fn(),
    selectLocalBackupFolder: vi.fn(async () => "/picked"),
    enableCloudSync: vi.fn(async () => {}),
    disableCloudSync: vi.fn(async () => {}),
    syncNow: vi.fn(async () => {}),
    deleteCloudVault: vi.fn(async () => {}),
  };
}

const ROOT = "[data-cv-settings]";
const scope = () => document.querySelector<HTMLElement>(ROOT)!;
const renderTab = (vaultOf: SettingsVault | null = NORTHWIND) => render(<div data-cv-settings=""><BackupTab vault={vaultOf} /></div>);

// jsdom has no innerText, which the harness's in-page code reads; textContent stands in for it.
const hadInnerText = "innerText" in HTMLElement.prototype;
beforeAll(() => {
  if (!hadInnerText) {
    Object.defineProperty(HTMLElement.prototype, "innerText", { configurable: true, get() { return this.textContent ?? ""; } });
  }
});
afterAll(() => {
  if (!hadInnerText) delete (HTMLElement.prototype as { innerText?: string }).innerText;
});

beforeEach(() => {
  vi.mocked(useVaultStore.setState).mockClear();
  vault.state = vaultState(false);
  auth.state = { user: null, authMode: "local" };
  tier.cloud = false;
});

describe("Settings > Backup acts on the vault picked at the top", () => {
  it("loads that vault's backup state and files by its id, and writes the date with the month spelled out", () => {
    vault.state = vaultState(true);
    renderTab();
    const state = vault.state as ReturnType<typeof vaultState>;
    expect(state.fetchLocalBackupState).toHaveBeenCalledWith("L-north");
    expect(state.fetchCloudSyncState).toHaveBeenCalledWith("L-north");
    expect(state.listLocalBackups).toHaveBeenCalledWith("L-north");
    const status = screen.getByText(/^Last backup:/).textContent!;
    expect(status).toMatch(/Sep 28, 2026/);
    expect(status).not.toMatch(/\d+\/\d+\/\d+/);
  });

  it("clears the numbers of the vault shown before while the picked vault's own load", () => {
    renderTab();
    expect(useVaultStore.setState).toHaveBeenCalledWith({ localBackupState: null, cloudSyncState: null, localBackups: [] });
  });

  it("local backup off, now and delete name the picked vault", async () => {
    vault.state = vaultState(true);
    renderTab();
    const state = vault.state as ReturnType<typeof vaultState>;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Back up now" }));
    });
    expect(state.localBackupNow).toHaveBeenCalledWith("L-north");
    fireEvent.click(screen.getAllByRole("button", { name: "Delete backup" })[0]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect(state.deleteLocalBackup).toHaveBeenCalledWith("/b/1", "L-north");
    const toggle = cv.pickOne(cv.pickClosest([...scope().querySelectorAll("label")].find((l) => l.textContent === "Local backup")!, scope(), S.toggleRow), S.toggle) as HTMLElement;
    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(state.disableLocalBackup).toHaveBeenCalledWith("L-north");
  });

  it("cloud backup on, now and delete name the picked vault", async () => {
    auth.state = { user: { id: "u" }, authMode: "authenticated" };
    tier.cloud = true;
    vault.state = vaultState(false, true);
    renderTab();
    const state = vault.state as ReturnType<typeof vaultState>;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Upload now" }));
    });
    expect(state.syncNow).toHaveBeenCalledWith("L-north");
    const label = [...scope().querySelectorAll("label")].find((l) => l.textContent === "Cloud backup")!;
    await act(async () => {
      fireEvent.click(cv.pickOne(cv.pickClosest(label, scope(), S.toggleRow), S.toggle) as HTMLElement);
    });
    expect(state.disableCloudSync).toHaveBeenCalledWith("L-north");
  });

  it("a team vault gets the team message and no backup controls", () => {
    renderTab({ id: "tv-1", kind: "team", name: "Clinic", path: null, unlocked: true });
    expect(screen.getByText(/Clinic is a team vault\. Your team keeps it on the server; backups here are for personal vaults\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Back up now" })).toBeNull();
    const state = vault.state as ReturnType<typeof vaultState>;
    expect(state.fetchLocalBackupState).not.toHaveBeenCalled();
  });

  it("a vault that is not unlocked asks to unlock it first and loads nothing", () => {
    renderTab({ ...NORTHWIND, unlocked: false });
    expect(screen.getByText("Unlock Northwind Infrastructure to change its backups.")).toBeInTheDocument();
    const state = vault.state as ReturnType<typeof vaultState>;
    expect(state.fetchLocalBackupState).not.toHaveBeenCalled();
  });

  it("shows nothing with no vault open", () => {
    renderTab(null);
    expect(scope().textContent).toBe("");
  });
});

describe("Settings > Backup hooks (B22, B23, B24, B39, B40, B41)", () => {
  it("keeps the Local backup <label> with its Switch a direct child of the toggle row, and the harness clicks it", async () => {
    renderTab();
    const label = [...scope().querySelectorAll("label")].find((l) => l.textContent === "Local backup")!;
    const row = cv.pickClosest(label, scope(), S.toggleRow)!;
    expect(row).toHaveAttribute("data-cv-toggle-row");
    const toggle = cv.pickOne(row, S.toggle)!;
    expect(toggle.parentElement).toBe(row);
    expect(toggle).toHaveAttribute("role", "switch");
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(label).toHaveAttribute("for", toggle.id);

    await act(async () => {
      expect(clickToggleInPage({ root: ROOT, label: "Local backup" }, { ...cv, S })).toBe("clicked");
    });
    const state = vault.state as ReturnType<typeof vaultState>;
    expect(state.selectLocalBackupFolder).toHaveBeenCalled();
    expect(state.enableLocalBackup).toHaveBeenCalledWith("/picked", "L-north");
  });

  it("lists the backup files through their hooks", () => {
    vault.state = vaultState(true);
    renderTab();
    expect(cv.usesHook(scope(), S.backupFiles)).toBe(true);
    const list = scope().querySelector(S.backupFiles.hook);
    const rows = cv.pickAll(list, S.backupRow);
    expect(rows).toHaveLength(2);
    expect(cv.pickOne(rows[0], S.backupName)?.textContent).toBe("vault-2026-09-28.conduit.bak");
    expect(cv.pickOne(rows[0], S.backupMeta)?.textContent).toMatch(/ - 2 KB$/);
    expect(list).toHaveAttribute("aria-label", "Backup files (2)");
    expect(screen.getByRole("button", { name: "Back up now" })).toBeEnabled();
  });

  it("writes a failed backup in the error color", () => {
    vault.state = vaultState(true);
    Object.assign((vault.state as ReturnType<typeof vaultState>).localBackupState, { status: "error", error: "Disk full" });
    renderTab();
    expect(screen.getByText("Error: Disk full")).toHaveClass("text-danger");
  });

  it("asks before deleting a backup file", async () => {
    vault.state = vaultState(true);
    renderTab();
    fireEvent.click(screen.getAllByRole("button", { name: "Delete backup" })[0]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    });
    expect((vault.state as ReturnType<typeof vaultState>).deleteLocalBackup).toHaveBeenCalledWith("/b/1", "L-north");
  });

  it("badges a Free user's Cloud backup section and disables its toggle", () => {
    auth.state = { user: { id: "u" }, authMode: "authenticated" };
    renderTab();
    const label = [...scope().querySelectorAll("label")].find((l) => l.textContent === "Cloud backup")!;
    const section = cv.pickClosest(label, scope(), S.cloudBackupSection)!;
    expect(section).toHaveAttribute("data-cv-cloud-backup-section");
    expect(cv.pickOne(scope(), S.cloudBackupBadge)?.textContent).toBe("Pro and Team");
    expect(section.textContent).toContain("Cloud backup is part of Pro and Team.");
    expect(within(section as HTMLElement).getAllByRole("button", { name: "See plans" })).toHaveLength(1);
    const toggle = cv.pickOne(cv.pickClosest(label, scope(), S.toggleRow), S.toggle) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    expect(clickToggleInPage({ root: ROOT, label: "Cloud backup" }, { ...cv, S })).toBe("disabled");
  });

  it("shows no badge on a plan with cloud backup", () => {
    auth.state = { user: { id: "u" }, authMode: "authenticated" };
    tier.cloud = true;
    vault.state = vaultState(false, true);
    renderTab();
    expect(cv.pickOne(scope(), S.cloudBackupBadge)).toBeNull();
    expect(screen.queryByRole("button", { name: "See plans" })).toBeNull();
    expect(screen.getByRole("button", { name: "Upload now" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete cloud backup" })).toBeInTheDocument();
  });
});
