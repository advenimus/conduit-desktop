/** The vault store holds every open vault; the single-vault fields describe the one in front of the user. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useVaultStore } from "../vaultStore";
import { useStartupVaultStore } from "../startupVaultStore";

interface Reported {
  id: string;
  kind: "personal" | "team";
  name: string | null;
  teamId: string | null;
  lockReason: "open_elsewhere" | "not_owner" | "update_required" | null;
}

const PERSONAL: Reported = { id: "lineage-1", kind: "personal", name: null, teamId: null, lockReason: null };
const CLINIC: Reported = { id: "tv-1", kind: "team", name: "Birchwood Clinic", teamId: "org-1", lockReason: null };

let reported: Reported[] = [];
let personalUnlocked = false;
const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();

const initial = useVaultStore.getState();

beforeEach(() => {
  reported = [];
  personalUnlocked = false;
  invoke.mockReset();
  invoke.mockImplementation(async (ch) => {
    if (ch === "open_vaults_list") return reported;
    if (ch === "vault_is_unlocked") return personalUnlocked;
    if (ch === "settings_get") return {};
    if (ch === "credential_list" || ch.startsWith("team_")) return [];
    return null;
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  useVaultStore.setState(initial, true);
});

const legacy = () => {
  const s = useVaultStore.getState();
  return { isUnlocked: s.isUnlocked, vaultType: s.vaultType, teamVaultId: s.teamVaultId, lockedReason: s.lockedReason };
};
const ids = () => useVaultStore.getState().openVaults.map((v) => [v.id, v.kind, v.unlocked]);

describe("several open vaults", () => {
  it("unlocking the personal vault and then opening a team vault holds both, and the old fields show the team vault", async () => {
    reported = [PERSONAL];
    await useVaultStore.getState().unlockVault("pw");
    expect(ids()).toEqual([["lineage-1", "personal", true]]);
    expect(legacy()).toEqual({ isUnlocked: true, vaultType: "personal", teamVaultId: null, lockedReason: null });

    reported = [PERSONAL, CLINIC];
    await useVaultStore.getState().openTeamVault("tv-1");
    expect(ids()).toEqual([["lineage-1", "personal", true], ["tv-1", "team", true]]);
    expect(useVaultStore.getState().activeVaultId).toBe("tv-1");
    expect(useVaultStore.getState().openVaults[1].name).toBe("Birchwood Clinic");
    expect(legacy()).toEqual({ isUnlocked: true, vaultType: "team", teamVaultId: "tv-1", lockedReason: null });
  });
});

async function personalInFrontWithClinicOpen(): Promise<void> {
  reported = [PERSONAL, CLINIC];
  await useVaultStore.getState().unlockVault("pw");
}

describe("every way to unlock the personal vault lists it under the id the main process reports", () => {
  const paths: Array<[string, () => Promise<unknown>]> = [
    ["first-time set-up", () => useVaultStore.getState().initializeVault("pw")],
    ["a new vault file", () => useVaultStore.getState().createVault("/v/New.conduit", "pw")],
    ["Touch ID", () => useVaultStore.getState().biometricUnlock()],
    ["restore from the cloud", () => useVaultStore.getState().restoreFromCloud("pw")],
    ["restore from a backup", () => useVaultStore.getState().restoreFromBackup("backups/1", "pw")],
    ["automatic unlock at startup", () => useStartupVaultStore.getState().autoUnlock({ password: "pw" } as never)],
  ];

  it.each(paths)("%s", async (_name, unlock) => {
    reported = [PERSONAL];
    invoke.mockImplementation(async (ch) => {
      if (ch === "open_vaults_list") return reported;
      if (ch === "vault_create") return "/v/New.conduit";
      if (ch === "vault_auto_unlock") return { ok: true };
      if (ch === "settings_get") return {};
      if (ch === "credential_list") return [];
      return null;
    });
    await unlock();
    expect(ids()).toEqual([["lineage-1", "personal", true]]);
    expect(useVaultStore.getState().activeVaultId).toBe("lineage-1");
  });
});

describe("locking the vault in front", () => {
  it("a soft lock marks the vault in front with its reason; the other open vault keeps its state", async () => {
    await personalInFrontWithClinicOpen();
    useVaultStore.getState().setSoftLocked("open_elsewhere");
    expect(useVaultStore.getState().openVaults).toEqual([
      { id: "lineage-1", kind: "personal", name: null, teamId: null, unlocked: false, lockedReason: "open_elsewhere" },
      { id: "tv-1", kind: "team", name: "Birchwood Clinic", teamId: "org-1", unlocked: true, lockedReason: null },
    ]);
    expect(legacy()).toEqual({ isUnlocked: false, vaultType: "personal", teamVaultId: null, lockedReason: "open_elsewhere" });
  });

  it("the Lock button locks the vault in front and clears its reason", async () => {
    await personalInFrontWithClinicOpen();
    useVaultStore.getState().setSoftLocked("not_owner");
    await useVaultStore.getState().lockVault();
    expect(ids()).toEqual([["lineage-1", "personal", false], ["tv-1", "team", true]]);
    expect(legacy()).toEqual({ isUnlocked: false, vaultType: "personal", teamVaultId: null, lockedReason: null });
  });

  it("a system lock with the team vault in front shows it locked and keeps it in front", async () => {
    await personalInFrontWithClinicOpen();
    await useVaultStore.getState().openTeamVault("tv-1");
    useVaultStore.getState().setLocked();
    expect(ids()).toEqual([["lineage-1", "personal", true], ["tv-1", "team", false]]);
    expect(legacy()).toEqual({ isUnlocked: false, vaultType: "team", teamVaultId: "tv-1", lockedReason: null });
  });
});

describe("team vault open and close", () => {
  it("closing the team vault drops it and shows a locked personal vault; the personal vault stays listed", async () => {
    await personalInFrontWithClinicOpen();
    await useVaultStore.getState().openTeamVault("tv-1");
    await useVaultStore.getState().closeTeamVault();
    expect(ids()).toEqual([["lineage-1", "personal", true]]);
    expect(useVaultStore.getState().activeVaultId).toBeNull();
    expect(legacy()).toEqual({ isUnlocked: false, vaultType: "personal", teamVaultId: null, lockedReason: null });
  });

  it("a renamed team vault takes its new name from the main process", async () => {
    await personalInFrontWithClinicOpen();
    reported = [PERSONAL, { ...CLINIC, name: "Birchwood Family Clinic" }];
    await useVaultStore.getState().refreshOpenVaults();
    expect(useVaultStore.getState().openVaults.map((v) => v.name)).toEqual([null, "Birchwood Family Clinic"]);
  });
});

describe("rebuilding from the main process", () => {
  it("after a window reload the store lists what the main process holds, with the personal vault in front", async () => {
    reported = [PERSONAL, CLINIC];
    personalUnlocked = true;
    await useVaultStore.getState().checkVaultStatus();
    expect(ids()).toEqual([["lineage-1", "personal", true], ["tv-1", "team", true]]);
    expect(legacy()).toEqual({ isUnlocked: true, vaultType: "personal", teamVaultId: null, lockedReason: null });
  });

  it("a soft-locked personal vault is listed with its reason; the screens show it locked as before", async () => {
    reported = [{ ...PERSONAL, lockReason: "open_elsewhere" }];
    await useVaultStore.getState().checkVaultStatus();
    expect(useVaultStore.getState().openVaults).toMatchObject([{ id: "lineage-1", unlocked: false, lockedReason: "open_elsewhere" }]);
    expect(legacy()).toEqual({ isUnlocked: false, vaultType: "personal", teamVaultId: null, lockedReason: null });
  });

  it("a vault the main process no longer holds is dropped, unless it is the one in front", async () => {
    await personalInFrontWithClinicOpen();
    reported = [PERSONAL];
    await useVaultStore.getState().refreshOpenVaults();
    expect(ids()).toEqual([["lineage-1", "personal", true]]);
  });

  it("an answer the main process cannot give leaves the list as it was", async () => {
    await personalInFrontWithClinicOpen();
    invoke.mockImplementation(async (ch) => {
      if (ch === "open_vaults_list") throw new Error("No handler registered");
      return null;
    });
    await useVaultStore.getState().refreshOpenVaults();
    expect(ids()).toEqual([["lineage-1", "personal", true], ["tv-1", "team", true]]);
  });
});

describe("older writes of the single-vault fields", () => {
  it("an unlock written before the main process reports the vault is listed, then takes the reported id", async () => {
    useVaultStore.setState({ isUnlocked: true });
    expect(legacy()).toEqual({ isUnlocked: true, vaultType: "personal", teamVaultId: null, lockedReason: null });
    expect(useVaultStore.getState().openVaults).toHaveLength(1);

    reported = [PERSONAL];
    await useVaultStore.getState().refreshOpenVaults();
    expect(ids()).toEqual([["lineage-1", "personal", true]]);
    expect(useVaultStore.getState().activeVaultId).toBe("lineage-1");
  });

  it("a team vault written in front is listed under its id", () => {
    useVaultStore.setState({ isUnlocked: true, vaultType: "team", teamVaultId: "tv-9" });
    expect(ids()).toEqual([["tv-9", "team", true]]);
    expect(legacy()).toEqual({ isUnlocked: true, vaultType: "team", teamVaultId: "tv-9", lockedReason: null });
  });

  it("other fields written beside the single-vault fields are kept", () => {
    useVaultStore.setState({ currentVaultPath: "/v/Work.conduit", vaultType: "personal", isUnlocked: false, error: "x" });
    expect(useVaultStore.getState()).toMatchObject({ currentVaultPath: "/v/Work.conduit", error: "x", isUnlocked: false });
  });

  it("a write of the list wins over single-vault fields written beside it", () => {
    useVaultStore.setState({ openVaults: [], activeVaultId: null, isUnlocked: true });
    expect(legacy().isUnlocked).toBe(false);
  });
});
