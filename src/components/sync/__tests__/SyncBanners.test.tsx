import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import SyncBanners from "../SyncBanners";
import { heldChangesText } from "../PromptBanner";
import { useSyncStore } from "../../../stores/syncStore";
import { useVaultStore } from "../../../stores/vaultStore";
import type { OpenVaultView } from "../../../stores/open-vault-list";
import type { CopyInfo, FileHint, SyncPrompt, SyncStateResponse, VaultOwnership, VaultOwnershipRow } from "../../../types/sync";

const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();

function lockedVault(id: string, displayName: string): OpenVaultView {
  return { id, kind: "personal", name: null, teamId: null, path: `/cloud/${displayName}.conduit`, displayName, unlocked: false, lockedReason: "open_elsewhere" };
}

function stateWith(prompts: readonly SyncPrompt[]): SyncStateResponse {
  return {
    enabled: true,
    killSwitch: false,
    vault: { lineageId: "L", path: "/cloud/Vault.conduit", fileName: "Vault.conduit", shared: true, engine: true },
    status: {
      lineageId: "L",
      fileName: "Vault.conduit",
      kind: "paused",
      pauseReason: null,
      waiting: null,
      pendingPublish: false,
      unsyncedOps: 0,
      conflictCount: 0,
      lastSyncedMs: null,
      backoffUntilMs: null,
      sessionBadge: null,
      networkRoot: false,
      prompts,
      otherCopies: [],
    },
    deviceLimit: null,
    sideFiles: [],
    notices: [],
    pendingVaults: [],
    softLocked: false,
    ownership: null,
    deviceCap: null,
  };
}

beforeEach(() => {
  invoke.mockResolvedValue(null);
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  useVaultStore.setState({ openVaults: [], activeVaultId: null });
  useSyncStore.setState({ deferredPrompts: new Set(), reviewBannerClosedFor: null, openWaiting: null, takeoverMode: false });
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
});

describe("SyncBanners", () => {
  it("[Keep working on this device] keeps the banner away although the engine raises it again", () => {
    const missing: SyncPrompt = { kind: "file-missing", id: "file-missing", path: "/cloud/Vault.conduit" };
    useSyncStore.setState({ state: stateWith([missing]) });
    const { rerender } = render(<SyncBanners />);
    fireEvent.click(screen.getByText("Keep working on this device"));
    useSyncStore.setState({ state: stateWith([missing]) });
    rerender(<SyncBanners />);
    expect(screen.queryByText(/Vault file not found/)).toBeNull();
  });

  it("a password prompt put off with [Later] stays reachable from a banner", () => {
    const epoch: SyncPrompt = { kind: "epoch-newer", id: "epoch-1", changedByDeviceName: "iPhone", changedMs: 1 };
    useSyncStore.setState({ state: stateWith([epoch]), deferredPrompts: new Set(["epoch-1"]) });
    render(<SyncBanners />);
    fireEvent.click(screen.getByText("Enter password"));
    expect(useSyncStore.getState().deferredPrompts.has("epoch-1")).toBe(false);
  });
});

describe("every banner at the top", () => {
  type Kind = SyncPrompt["kind"];
  type Sample<K extends Kind> = Omit<Extract<SyncPrompt, { kind: K }>, "kind" | "id">;
  const copy: CopyInfo = { path: "/cloud/Vault 2.conduit", name: "Vault 2.conduit", sha256: "a", cls: "needs-review", changes: 2, deletions: 1 };
  const file: FileHint = { file_id: "f", location: "iCloud Drive", file_name: "Vault.conduit" };
  // By kind, so a new prompt does not compile until it is here too.
  const SAMPLES: { readonly [K in Kind]: Sample<K> } = {
    "file-missing": { path: "/cloud/Vault.conduit" },
    "foreign-other-vault": { path: "/cloud/Vault.conduit" },
    "foreign-newer-format": { path: "/cloud/Vault.conduit", syncFormat: 9 },
    "side-files": { upgradeWording: false, walNonEmpty: false },
    "epoch-newer": { changedByDeviceName: "iPhone", changedMs: 1 },
    "epoch-legacy": {},
    "epoch-concurrent": { epochIds: ["a", "b"] },
    "held-legacy": { deletes: 1, reverts: 1 },
    "copy-review": { copy },
    "same-device-copy": { copy },
    "different-copies": { deviceUuid: "d", deviceName: "iPhone", theirs: file, ours: file },
    candidate: { candidateId: "c", label: "iPhone" },
  };

  it("carries the mark the title bar rules name, without which it would block clicks on a dialog over it", async () => {
    const untilMs = Date.now() + 86_400_000;
    const open = (id: string, displayName: string): OpenVaultView => ({ ...lockedVault(id, displayName), unlocked: true, lockedReason: null });
    const row = (lineageId: string, ownership: VaultOwnership): VaultOwnershipRow => ({ lineageId, fileName: `${lineageId}.conduit`, path: `/cloud/${lineageId}.conduit`, engine: true, ownership });
    const rows = [row("L", { kind: "grace", untilMs }), row("M", { kind: "owner", releaseAfterMs: null, sharedUntilMs: untilMs })];
    invoke.mockImplementation(async (channel) => (channel === "sync_ownership_list" ? rows : null));
    useVaultStore.setState({
      openVaults: [
        open("L", "Lab"),
        open("M", "Home"),
        lockedVault("A", "Away"),
        { ...lockedVault("B", "Borrowed"), lockedReason: "not_owner" },
        { ...lockedVault("C", "Newer"), lockedReason: "update_required" },
      ],
      activeVaultId: "L",
      isUnlocked: true,
      vaultType: "personal",
      lockedReason: null,
    });
    const prompts = Object.entries(SAMPLES).map(([kind, sample]) => ({ kind, id: kind, ...sample }) as SyncPrompt);
    const state = stateWith(prompts);
    useSyncStore.setState({
      state: { ...state, ownerCheckSkipped: true, status: { ...state.status!, conflictCount: 1 } },
      deferredPrompts: new Set(["epoch-newer"]),
      openWaiting: { purpose: "stale-file", devices: [{ deviceId: "d", deviceName: "iPhone", savedAtMs: 1 }], blocking: false, stopOffered: false, sinceMs: 1 },
    });
    const { container } = render(<SyncBanners />);
    await screen.findByText(/Another Conduit account is using Home until/);
    expect(container.children).toHaveLength(17);
    expect([...container.children].filter((banner) => !banner.hasAttribute("data-cv-top-banner")).map((banner) => banner.textContent)).toEqual([]);
  });
});

describe("SyncBanner markup (spec 3.8)", () => {
  function bannerOf(text: string | RegExp): HTMLElement {
    return screen.getByText(text).closest('[role="status"]') as HTMLElement;
  }

  it("keeps role=status, the text in span.flex-1 with data-cv-banner-text, and its actions as buttons", () => {
    useSyncStore.setState({ state: { ...stateWith([]), status: { ...stateWith([]).status!, conflictCount: 1 } } });
    render(<SyncBanners />);
    const banner = bannerOf("1 change from your other devices needs review.");
    expect(banner).not.toBeNull();
    const text = banner.querySelector("span.flex-1") as HTMLElement;
    expect(text.hasAttribute("data-cv-banner-text")).toBe(true);
    expect(text.textContent).toBe("1 change from your other devices needs review.");
    const buttons = [...banner.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Review", "Later"]);
    expect(buttons.map((b) => b.getAttribute("type"))).toEqual(["button", "button"]);
  });

  it("draws the primary action filled and the others secondary", () => {
    useSyncStore.setState({ state: { ...stateWith([]), status: { ...stateWith([]).status!, conflictCount: 2 } } });
    render(<SyncBanners />);
    const review = screen.getByRole("button", { name: "Review" });
    const later = screen.getByRole("button", { name: "Later" });
    expect(review.className).toContain("bg-btn-primary");
    expect(later.className).not.toContain("bg-btn-primary");
    expect(later.className).toContain("--c-btn-secondary-bg");
    expect(bannerOf(/2 changes from your other devices need review/).className).toContain("bg-warning-fill");
  });

  it("keeps Use here instead as the primary action of the soft lock banner", () => {
    useVaultStore.setState({ openVaults: [lockedVault("L", "Lab")], activeVaultId: "L" });
    render(<SyncBanners />);
    const banner = bannerOf("Lab is open on another device. Your open connections keep running.");
    expect([...banner.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Use here instead", "Close vault"]);
    expect(screen.getByRole("button", { name: "Use here instead" }).className).toContain("bg-btn-primary");
    expect(banner.className).toContain("bg-selected");
  });

  it("Close vault on the soft lock banner closes only the vault the banner is about", async () => {
    invoke.mockResolvedValue({ chats: [] });
    useVaultStore.setState({
      openVaults: [
        lockedVault("L", "Lab"),
        { id: "L2", kind: "personal", name: null, teamId: null, path: "/cloud/Other.conduit", unlocked: true, lockedReason: null },
      ],
      activeVaultId: "L",
    });
    render(<SyncBanners />);
    fireEvent.click(screen.getByRole("button", { name: "Close vault" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("vault_close", { vaultId: "L" }));
    expect(invoke).not.toHaveBeenCalledWith("vault_lock", expect.anything());
  });

  it("two soft-locked vaults get two banners, each naming its vault; Close vault on the second closes only it", async () => {
    invoke.mockResolvedValue({ chats: [] });
    useVaultStore.setState({ openVaults: [lockedVault("L", "Lab"), lockedVault("L2", "Home")], activeVaultId: "L" });
    render(<SyncBanners />);
    expect(screen.getByText("Lab is open on another device. Your open connections keep running.")).toBeInTheDocument();
    const home = bannerOf("Home is open on another device. Your open connections keep running.");
    fireEvent.click(within(home).getByRole("button", { name: "Close vault" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("vault_close", { vaultId: "L2" }));
    expect(invoke).not.toHaveBeenCalledWith("vault_close", { vaultId: "L" });
  });

  it("Use here instead brings that vault to front before it asks to unlock", async () => {
    const original = useVaultStore.getState().activateVault;
    const activateVault = vi.fn(async (id: string) => useVaultStore.setState({ activeVaultId: id }));
    useVaultStore.setState({ openVaults: [lockedVault("L", "Lab"), lockedVault("L2", "Home")], activeVaultId: "L", activateVault });
    const unlockRequests = vi.fn();
    document.addEventListener("conduit:unlock-vault", unlockRequests);
    try {
      render(<SyncBanners />);
      const home = bannerOf("Home is open on another device. Your open connections keep running.");
      fireEvent.click(within(home).getByRole("button", { name: "Use here instead" }));
      await waitFor(() => expect(unlockRequests).toHaveBeenCalledTimes(1));
      expect(activateVault).toHaveBeenCalledWith("L2");
      expect(useSyncStore.getState().takeoverMode).toBe(true);
    } finally {
      document.removeEventListener("conduit:unlock-vault", unlockRequests);
      useVaultStore.setState({ activateVault: original });
    }
  });
});

describe("heldChangesText", () => {
  it("names only the parts that happened", () => {
    expect(heldChangesText(2, 1)).toBe("deleted 2 items and changed 1 item back");
    expect(heldChangesText(0, 1)).toBe("changed 1 item back");
    expect(heldChangesText(2, 0)).toBe("deleted 2 items");
  });
});
