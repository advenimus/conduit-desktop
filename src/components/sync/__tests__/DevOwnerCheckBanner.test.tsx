import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import SyncBanners from "../SyncBanners";
import { useSyncStore } from "../../../stores/syncStore";
import { useVaultStore } from "../../../stores/vaultStore";
import type { SyncStateResponse } from "../../../types/sync";

function stateWith(ownerCheckSkipped: boolean | undefined): SyncStateResponse {
  return {
    enabled: true,
    killSwitch: false,
    vault: { lineageId: "L", path: "/cloud/Vault.conduit", fileName: "Vault.conduit", shared: true, engine: true },
    status: null,
    deviceLimit: null,
    sideFiles: [],
    notices: [],
    pendingVaults: [],
    softLocked: false,
    ownership: null,
    deviceCap: null,
    ownerCheckSkipped,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  window.electron = { platform: "darwin", invoke: vi.fn().mockResolvedValue([]), send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  useVaultStore.setState({ lockedReason: null, isUnlocked: true, vaultType: "personal" });
  useSyncStore.setState({ openWaiting: null, deferredPrompts: new Set(), reviewBannerClosedFor: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("dev owner check banner", () => {
  it("shows while the owner check is skipped", () => {
    useSyncStore.setState({ state: stateWith(true) });
    render(<SyncBanners />);
    expect(screen.getByText(/Owner check skipped \(dev\)/)).toBeTruthy();
  });

  it.each([false, undefined])("is hidden when the flag is %s", (flag) => {
    useSyncStore.setState({ state: stateWith(flag) });
    render(<SyncBanners />);
    expect(screen.queryByText(/Owner check skipped/)).toBeNull();
  });

  it("closes with its X, stays closed for the rest of the day, and comes back the next day", () => {
    vi.useFakeTimers({ now: new Date("2026-12-28T12:00:00Z"), toFake: ["Date"] });
    useSyncStore.setState({ state: stateWith(true) });
    const first = render(<SyncBanners />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/Owner check skipped/)).toBeNull();

    first.unmount();
    const restarted = render(<SyncBanners />);
    expect(screen.queryByText(/Owner check skipped/)).toBeNull();

    restarted.unmount();
    vi.setSystemTime(new Date("2026-12-29T12:00:00Z"));
    render(<SyncBanners />);
    expect(screen.getByText(/Owner check skipped/)).toBeTruthy();
  });

  it("is hidden for a private vault, where no owner tag exists", () => {
    const state = stateWith(true);
    useSyncStore.setState({ state: { ...state, vault: state.vault && { ...state.vault, shared: false } } });
    render(<SyncBanners />);
    expect(screen.queryByText(/Owner check skipped/)).toBeNull();
  });

  it("is hidden with no personal vault open", () => {
    useVaultStore.setState({ isUnlocked: false });
    useSyncStore.setState({ state: stateWith(true) });
    render(<SyncBanners />);
    expect(screen.queryByText(/Owner check skipped/)).toBeNull();
  });
});
