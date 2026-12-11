/** Lock All Vaults: every open vault locks, the tabs go, and the window stays in the app with each vault as a locked row. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useVaultStore } from "../vaultStore";
import { useSessionStore } from "../sessionStore";
import { useEntryStore } from "../entryStore";

const WORK = { id: "lineage-1", kind: "personal", name: null, teamId: null, lockReason: null, path: "/v/Work.conduit" };
const HOME = { id: "lineage-2", kind: "personal", name: null, teamId: null, lockReason: null, path: "/v/Home.conduit" };

let report: { vaults: unknown[]; activeId: string | null } = { vaults: [], activeId: null };
const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();
const initial = useVaultStore.getState();

beforeEach(() => {
  report = { vaults: [WORK, HOME], activeId: WORK.id };
  invoke.mockReset();
  invoke.mockImplementation(async (ch) => {
    if (ch === "open_vaults_list") return report;
    if (ch === "settings_get") return { recent_vaults: ["/v/Work.conduit", "/v/Home.conduit"] };
    return null;
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
  useVaultStore.setState(initial, true);
});

describe("locking every vault", () => {
  it("locks them all in the main process, closes the tabs and empties the entry lists", async () => {
    await useVaultStore.getState().refreshOpenVaults();
    useVaultStore.getState().setShowVaultHub(false);
    useSessionStore.setState({ sessions: [{ id: "ssh-1" } as never] });
    useEntryStore.setState({ entries: [{ id: "e-1" } as never], folders: [] });
    report = { vaults: [], activeId: null };

    await useVaultStore.getState().lockAllVaults();

    expect(invoke).toHaveBeenCalledWith("vault_lock", undefined);
    expect(useVaultStore.getState().openVaults).toEqual([]);
    expect(useSessionStore.getState().sessions.map((s) => s.id)).not.toContain("ssh-1");
    expect(useEntryStore.getState().entries).toEqual([]);
  });

  it("stays in the app shell instead of jumping to the Vault Hub, and lists the vaults as locked rows", async () => {
    await useVaultStore.getState().refreshOpenVaults();
    useVaultStore.getState().setShowVaultHub(false);
    report = { vaults: [], activeId: null };

    await useVaultStore.getState().lockAllVaults();

    expect(useVaultStore.getState().showVaultHub).toBe(false);
    expect(useVaultStore.getState().recentVaults).toEqual(["/v/Work.conduit", "/v/Home.conduit"]);
  });

  it("leaves the window as it was when the main process could not lock", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await useVaultStore.getState().refreshOpenVaults();
    useSessionStore.setState({ sessions: [{ id: "ssh-1" } as never] });
    invoke.mockImplementation(async (ch) => {
      if (ch === "vault_lock") throw new Error("busy");
      return report;
    });

    await useVaultStore.getState().lockAllVaults();

    expect(useSessionStore.getState().sessions.map((s) => s.id)).toEqual(["ssh-1"]);
    expect(useVaultStore.getState().openVaults).toHaveLength(2);
    error.mockRestore();
  });
});
