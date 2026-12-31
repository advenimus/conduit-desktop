import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, waitFor } from "@testing-library/react";
import SyncLayer from "../SyncLayer";
import { useSyncStore } from "../../../stores/syncStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { toast } from "../../common/Toast";

vi.mock("../../common/Toast", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const OLD = "/cloud/Vault.conduit";
const MOVED = "/cloud/Renamed.conduit";
const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();
const handlers = new Map<string, (payload: unknown) => void>();

beforeEach(() => {
  handlers.clear();
  invoke.mockImplementation((channel: string) => Promise.resolve(channel === "settings_get" ? { recent_vaults: [MOVED] } : null));
  const on = vi.fn((channel: string, cb: (payload: unknown) => void) => {
    handlers.set(channel, cb);
    return () => handlers.delete(channel);
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on, removeListener: vi.fn() };
  useSyncStore.setState({ state: null, displaced: null, displacing: null, sessionConflict: null, openWaiting: null, view: null, takeoverMode: false });
  useVaultStore.setState({ currentVaultPath: OLD, recentVaults: [OLD] });
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
});

const view = (id: string, kind: "personal" | "team" = "personal") => ({ id, kind, name: null, teamId: null, path: `/v/${id}.conduit`, unlocked: true, lockedReason: null });

function displaced(lineageId: string, reason = "takeover") {
  return { lineageId, reason, byDeviceName: "iPhone", openConnections: 0, runningJobs: 0, changesSaved: true, fileName: `${lineageId}.conduit`, minVersion: null, released: false, deviceCap: 5 };
}

describe("useSyncEvents: several vaults open", () => {
  beforeEach(() => {
    useVaultStore.setState({ openVaults: [view("A"), view("B")], activeVaultId: "B" });
  });

  const stateReads = () => invoke.mock.calls.filter(([channel]) => channel === "sync_get_state").length;

  it("reads the sync state again when a vault in the background is locked, so its row can say what is not synced", async () => {
    render(<SyncLayer />);
    await waitFor(() => expect(stateReads()).toBeGreaterThan(0));
    await new Promise((done) => setTimeout(done, 0));
    const before = stateReads();
    useVaultStore.setState({ openVaults: [{ ...view("A"), unlocked: false }, view("B")] });
    await waitFor(() => expect(stateReads()).toBe(before + 1));
  });

  it("does not read it again when an open vault only changes its name", async () => {
    render(<SyncLayer />);
    await waitFor(() => expect(stateReads()).toBeGreaterThan(0));
    await new Promise((done) => setTimeout(done, 0));
    const before = stateReads();
    useVaultStore.setState({ openVaults: [{ ...view("A"), name: "Office" }, view("B")] } as never);
    await new Promise((done) => setTimeout(done, 0));
    expect(stateReads()).toBe(before);
  });

  it("a vault in the background taken by another device does not lock the vault in front and shows no blocking notice", () => {
    render(<SyncLayer />);
    handlers.get("vault:session-displacing")?.({ lineageId: "A", reason: "takeover", byDeviceName: "iPhone" });
    expect(useSyncStore.getState().displacing).toBeNull();
    handlers.get("vault:session-displaced")?.(displaced("A"));
    expect(useVaultStore.getState().isUnlocked).toBe(true);
    expect(useVaultStore.getState().activeVaultId).toBe("B");
    expect(useSyncStore.getState().displaced).toBeNull();
  });

  it("the vault in front taken by another device locks its view and shows the notice, as before", () => {
    render(<SyncLayer />);
    handlers.get("vault:session-displacing")?.({ lineageId: "B", reason: "takeover", byDeviceName: "iPhone" });
    expect(useSyncStore.getState().displacing?.lineageId).toBe("B");
    handlers.get("vault:session-displaced")?.(displaced("B"));
    expect(useVaultStore.getState().isUnlocked).toBe(false);
    expect(useVaultStore.getState().lockedReason).toBe("open_elsewhere");
    expect(useSyncStore.getState().displaced?.lineageId).toBe("B");
  });

  it("a device-cap lockout shows its one notice even when it names a vault in the background", () => {
    render(<SyncLayer />);
    handlers.get("vault:session-displaced")?.(displaced("A", "device_cap"));
    expect(useSyncStore.getState().displaced?.reason).toBe("device_cap");
    expect(useVaultStore.getState().isUnlocked).toBe(false);
  });

  it("a device-cap lockout with a team vault in front leaves the team vault open", () => {
    useVaultStore.setState({ openVaults: [view("A"), view("tv-1", "team")], activeVaultId: "tv-1" });
    render(<SyncLayer />);
    handlers.get("vault:session-displaced")?.(displaced("A", "device_cap"));
    expect(useSyncStore.getState().displaced?.reason).toBe("device_cap");
    expect(useVaultStore.getState().isUnlocked).toBe(true);
    expect(useVaultStore.getState().vaultType).toBe("team");
  });
});

describe("useSyncEvents: a vault yielded to another device", () => {
  beforeEach(() => {
    vi.mocked(toast.info).mockClear();
    useVaultStore.setState({ openVaults: [view("A"), view("B")], activeVaultId: "B" });
  });

  it("names the vault in front in its toast", () => {
    render(<SyncLayer />);
    handlers.get("vault:session-displaced")?.(displaced("B", "yielded"));
    expect(toast.info).toHaveBeenCalledWith("B locked on this device", "It stays open on iPhone.");
    expect(useSyncStore.getState().displaced).toBeNull();
  });

  it("names a vault in the background too, and says the other vaults stay open", () => {
    render(<SyncLayer />);
    handlers.get("vault:session-displaced")?.(displaced("A", "takeover"));
    expect(toast.info).toHaveBeenCalledWith("A locked on this device", "It is open on iPhone. Your other vaults stay open.");
  });
});

describe("useSyncEvents: the open vault's file moved (spec 5.9)", () => {
  it("points the vault store and the recent list at the new file", async () => {
    render(<SyncLayer />);
    const moved = handlers.get("vault:path-changed");
    expect(moved).toBeDefined();
    moved?.({ path: MOVED });
    expect(useVaultStore.getState().currentVaultPath).toBe(MOVED);
    await waitFor(() => expect(useVaultStore.getState().recentVaults).toEqual([MOVED]));
    expect(invoke).toHaveBeenCalledWith("settings_get", undefined);
  });

  it("ignores an event without a path", () => {
    render(<SyncLayer />);
    handlers.get("vault:path-changed")?.({});
    expect(useVaultStore.getState().currentVaultPath).toBe(OLD);
  });
});
