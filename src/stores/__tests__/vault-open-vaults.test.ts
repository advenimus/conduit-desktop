/**
 * The vault store holds every vault the main process holds open, as it reports them (every
 * change is pushed); the single-vault fields describe the one in front of the user.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OPEN_VAULTS_CHANGED_EVENT, useVaultStore, watchOpenVaults } from "../vaultStore";
import { useStartupVaultStore } from "../startupVaultStore";
import { useSessionStore } from "../sessionStore";
import { followSystemLock } from "../system-lock";

interface Reported {
  id: string;
  kind: "personal" | "team";
  name: string | null;
  teamId: string | null;
  lockReason: "open_elsewhere" | "not_owner" | "update_required" | null;
  path: string | null;
}

const WORK: Reported = { id: "lineage-1", kind: "personal", name: null, teamId: null, lockReason: null, path: "/v/Work.conduit" };
const HOME: Reported = { id: "lineage-2", kind: "personal", name: null, teamId: null, lockReason: null, path: "/v/Home.conduit" };
const CLINIC: Reported = { id: "tv-1", kind: "team", name: "Birchwood Clinic", teamId: "org-1", lockReason: null, path: null };

let report: { vaults: Reported[]; activeId: string | null } = { vaults: [], activeId: null };
const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();
const pushed = new Map<string, (payload: unknown) => void>();

const initial = useVaultStore.getState();

function reportOf(vaults: Reported[], activeId: string | null): void {
  report = { vaults, activeId };
}

beforeEach(() => {
  reportOf([], null);
  pushed.clear();
  invoke.mockReset();
  invoke.mockImplementation(async (ch) => {
    if (ch === "open_vaults_list" || ch === "open_vaults_activate") return report;
    if (ch === "vault_is_unlocked") return report.activeId !== null;
    if (ch === "vault_open") return { filePath: "/v/Work.conduit", exists: true, unlocked: report.activeId !== null };
    if (ch === "vault_create") return "/v/New.conduit";
    if (ch === "vault_auto_unlock") return { ok: true };
    if (ch === "settings_get") return {};
    if (ch === "credential_list" || ch.startsWith("team_")) return [];
    return null;
  });
  const on = vi.fn((channel: string, cb: (payload: unknown) => void) => {
    pushed.set(channel, cb);
    return () => pushed.delete(channel);
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on, removeListener: vi.fn() };
  useVaultStore.setState(initial, true);
});

const legacy = () => {
  const s = useVaultStore.getState();
  return { isUnlocked: s.isUnlocked, vaultType: s.vaultType, teamVaultId: s.teamVaultId, lockedReason: s.lockedReason };
};
const ids = () => useVaultStore.getState().openVaults.map((v) => [v.id, v.kind, v.unlocked]);

describe("several open vaults", () => {
  it("unlocking a personal vault and then opening a team vault holds both, and the old fields show the team vault", async () => {
    reportOf([WORK], WORK.id);
    await useVaultStore.getState().unlockVault("pw");
    expect(ids()).toEqual([["lineage-1", "personal", true]]);
    expect(legacy()).toEqual({ isUnlocked: true, vaultType: "personal", teamVaultId: null, lockedReason: null });

    reportOf([WORK, CLINIC], CLINIC.id);
    await useVaultStore.getState().openTeamVault("tv-1");
    expect(ids()).toEqual([["lineage-1", "personal", true], ["tv-1", "team", true]]);
    expect(useVaultStore.getState().activeVaultId).toBe("tv-1");
    expect(useVaultStore.getState().openVaults[1].name).toBe("Birchwood Clinic");
    expect(legacy()).toEqual({ isUnlocked: true, vaultType: "team", teamVaultId: "tv-1", lockedReason: null });
  });

  it("two personal vaults are listed with their files; bringing one to front makes it the vault the screens show", async () => {
    reportOf([WORK, HOME], HOME.id);
    await useVaultStore.getState().refreshOpenVaults();
    expect(ids()).toEqual([["lineage-1", "personal", true], ["lineage-2", "personal", true]]);
    reportOf([WORK, HOME], WORK.id);
    await useVaultStore.getState().activateVault("lineage-1");
    expect(invoke).toHaveBeenCalledWith("open_vaults_activate", { vaultId: "lineage-1" });
    expect(useVaultStore.getState().activeVaultId).toBe("lineage-1");
    expect(useVaultStore.getState().currentVaultPath).toBe("/v/Work.conduit");
    expect(legacy().isUnlocked).toBe(true);
  });

  it("choosing the file of an open vault brings it to front and reports no unlock is needed", async () => {
    reportOf([WORK, CLINIC], WORK.id);
    await expect(useVaultStore.getState().openVault("/v/Work.conduit")).resolves.toBe(true);
    expect(legacy()).toEqual({ isUnlocked: true, vaultType: "personal", teamVaultId: null, lockedReason: null });
  });

  it("choosing another file keeps the open vaults listed and their tabs, and shows the new file locked", async () => {
    useSessionStore.setState({ sessions: [{ id: "ssh-1" } as never] });
    reportOf([WORK, CLINIC], null);
    await expect(useVaultStore.getState().openVault("/v/Other.conduit")).resolves.toBe(false);
    expect(ids()).toEqual([["lineage-1", "personal", true], ["tv-1", "team", true]]);
    expect(legacy().isUnlocked).toBe(false);
    expect(useSessionStore.getState().sessions.map((s) => s.id)).toEqual(["ssh-1"]);
  });
});

describe("every way to unlock a personal vault lists it under the id the main process reports", () => {
  const paths: Array<[string, () => Promise<unknown>]> = [
    ["first-time set-up", () => useVaultStore.getState().initializeVault("pw")],
    ["a new vault file", () => useVaultStore.getState().createVault("/v/New.conduit", "pw")],
    ["Touch ID", () => useVaultStore.getState().biometricUnlock()],
    ["restore from the cloud", () => useVaultStore.getState().restoreFromCloud("pw")],
    ["restore from a backup", () => useVaultStore.getState().restoreFromBackup("backups/1", "pw")],
    ["automatic unlock at startup", () => useStartupVaultStore.getState().autoUnlock({ password: "pw" } as never)],
  ];

  it.each(paths)("%s", async (_name, unlock) => {
    reportOf([WORK], WORK.id);
    await unlock();
    expect(ids()).toEqual([["lineage-1", "personal", true]]);
    expect(useVaultStore.getState().activeVaultId).toBe("lineage-1");
  });
});

describe("the main process pushes every change", () => {
  it("a vault opened, soft-locked or closed elsewhere shows at once, and the vault in front follows", () => {
    const stop = watchOpenVaults();
    const push = pushed.get(OPEN_VAULTS_CHANGED_EVENT)!;
    push({ vaults: [WORK, HOME], activeId: WORK.id });
    expect(ids()).toEqual([["lineage-1", "personal", true], ["lineage-2", "personal", true]]);
    push({ vaults: [WORK, { ...HOME, lockReason: "open_elsewhere" }], activeId: WORK.id });
    expect(useVaultStore.getState().openVaults[1]).toMatchObject({ unlocked: false, lockedReason: "open_elsewhere" });
    expect(legacy()).toEqual({ isUnlocked: true, vaultType: "personal", teamVaultId: null, lockedReason: null });
    push({ vaults: [HOME], activeId: null });
    expect(ids()).toEqual([["lineage-2", "personal", true]]);
    expect(legacy().isUnlocked).toBe(false);
    push({ nonsense: true });
    expect(ids()).toEqual([["lineage-2", "personal", true]]);
    stop();
    expect(pushed.has(OPEN_VAULTS_CHANGED_EVENT)).toBe(false);
  });
});

describe("locking", () => {
  it("a soft lock marks the vault in front with its reason; the other open vault keeps its state", async () => {
    reportOf([WORK, CLINIC], WORK.id);
    await useVaultStore.getState().refreshOpenVaults();
    useVaultStore.getState().setSoftLocked("open_elsewhere");
    expect(useVaultStore.getState().openVaults).toEqual([
      { id: "lineage-1", kind: "personal", name: null, teamId: null, path: "/v/Work.conduit", displayName: null, unlocked: false, lockedReason: "open_elsewhere" },
      { id: "tv-1", kind: "team", name: "Birchwood Clinic", teamId: "org-1", path: null, displayName: null, unlocked: true, lockedReason: null },
    ]);
    expect(legacy()).toEqual({ isUnlocked: false, vaultType: "personal", teamVaultId: null, lockedReason: "open_elsewhere" });
  });

  it("the Lock button locks every vault and lists none", async () => {
    reportOf([WORK, CLINIC], WORK.id);
    await useVaultStore.getState().refreshOpenVaults();
    const stop = watchOpenVaults();
    await useVaultStore.getState().lockAllVaults();
    pushed.get(OPEN_VAULTS_CHANGED_EVENT)!({ vaults: [], activeId: null });
    stop();
    expect(invoke).toHaveBeenCalledWith("vault_lock", undefined);
    expect(ids()).toEqual([]);
    expect(legacy()).toEqual({ isUnlocked: false, vaultType: "personal", teamVaultId: null, lockedReason: null });
  });

  it("locking one vault leaves the others open, and their tabs", async () => {
    useSessionStore.setState({ sessions: [{ id: "ssh-1" } as never] });
    reportOf([WORK, HOME], HOME.id);
    await useVaultStore.getState().refreshOpenVaults();
    reportOf([WORK], null);
    await useVaultStore.getState().lockOneVault("lineage-2");
    expect(invoke).toHaveBeenCalledWith("vault_lock_one", { vaultId: "lineage-2" });
    expect(ids()).toEqual([["lineage-1", "personal", true]]);
    expect(useSessionStore.getState().sessions.map((s) => s.id)).toEqual(["ssh-1"]);
  });

  it("locking the last open vault clears the tabs", async () => {
    useSessionStore.setState({ sessions: [{ id: "ssh-1" } as never] });
    reportOf([WORK], WORK.id);
    await useVaultStore.getState().refreshOpenVaults();
    reportOf([], null);
    await useVaultStore.getState().lockOneVault("lineage-1");
    expect(useSessionStore.getState().sessions.map((s) => s.id)).not.toContain("ssh-1");
  });

  it.each([
    ["personal", WORK],
    ["team", CLINIC],
  ])("locking the last open vault (%s) leaves none open and nothing unlocked", async (_kind, vault) => {
    reportOf([vault], vault.id);
    await useVaultStore.getState().refreshOpenVaults();
    reportOf([], null);
    await useVaultStore.getState().lockOneVault(vault.id);
    expect(ids()).toEqual([]);
    expect(legacy().isUnlocked).toBe(false);
  });

  it("locking one vault while another stays open keeps the main screen", async () => {
    reportOf([WORK, CLINIC], CLINIC.id);
    await useVaultStore.getState().refreshOpenVaults();
    reportOf([WORK], WORK.id);
    await useVaultStore.getState().lockOneVault("tv-1");
    expect(ids()).toEqual([["lineage-1", "personal", true]]);
    expect(legacy().isUnlocked).toBe(true);
  });
});

describe("a lock from the main process (window closed, screen locked, idle)", () => {
  it("when trusted vaults stayed open, only the vaults that locked leave; the trusted vault keeps its tabs and screen", async () => {
    useSessionStore.setState({ sessions: [{ id: "ssh-1" } as never] });
    reportOf([WORK, HOME], HOME.id);
    await useVaultStore.getState().refreshOpenVaults();
    reportOf([WORK], WORK.id);
    await followSystemLock({ reason: "window-closed", stillOpen: true });
    expect(ids()).toEqual([["lineage-1", "personal", true]]);
    expect(legacy().isUnlocked).toBe(true);
    expect(useSessionStore.getState().sessions.map((s) => s.id)).toEqual(["ssh-1"]);
  });

  it("when every vault locked, the window shows locked and drops the tabs", async () => {
    useSessionStore.setState({ sessions: [{ id: "ssh-1" } as never] });
    reportOf([WORK], WORK.id);
    await useVaultStore.getState().refreshOpenVaults();
    await followSystemLock({ reason: "window-closed" });
    expect(legacy().isUnlocked).toBe(false);
    expect(useSessionStore.getState().sessions).toEqual([]);
  });
});

describe("team vault open and close", () => {
  it("opening the team vault takes down the startup connect error", async () => {
    useVaultStore.setState({ autoConnectError: "Could not reach the server" });
    reportOf([CLINIC], CLINIC.id);
    await useVaultStore.getState().openTeamVault("tv-1");
    expect(useVaultStore.getState().autoConnectError).toBeNull();
  });

  it("opening a personal vault leaves the team vault's connect error", async () => {
    useVaultStore.setState({ autoConnectError: "Could not reach the server" });
    reportOf([WORK], WORK.id);
    await useVaultStore.getState().unlockVault("pw");
    expect(useVaultStore.getState().autoConnectError).toBe("Could not reach the server");
  });

  it("closing the team vault in front brings the open personal vault back to front, keeping its tabs", async () => {
    useSessionStore.setState({ sessions: [{ id: "ssh-1" } as never] });
    reportOf([WORK, CLINIC], CLINIC.id);
    await useVaultStore.getState().openTeamVault("tv-1");
    reportOf([WORK], WORK.id);
    await useVaultStore.getState().closeTeamVault();
    expect(ids()).toEqual([["lineage-1", "personal", true]]);
    expect(useVaultStore.getState().activeVaultId).toBe("lineage-1");
    expect(legacy()).toEqual({ isUnlocked: true, vaultType: "personal", teamVaultId: null, lockedReason: null });
    expect(useSessionStore.getState().sessions.map((s) => s.id)).toEqual(["ssh-1"]);
  });

  it("closing the only open vault leaves none open", async () => {
    reportOf([CLINIC], CLINIC.id);
    await useVaultStore.getState().openTeamVault("tv-1");
    reportOf([], null);
    await useVaultStore.getState().closeTeamVault();
    expect(ids()).toEqual([]);
    expect(legacy().isUnlocked).toBe(false);
  });

  it("a renamed team vault takes its new name from the main process", async () => {
    reportOf([WORK, { ...CLINIC, name: "Birchwood Family Clinic" }], WORK.id);
    await useVaultStore.getState().refreshOpenVaults();
    expect(useVaultStore.getState().openVaults.map((v) => v.name)).toEqual([null, "Birchwood Family Clinic"]);
  });
});

describe("rebuilding from the main process", () => {
  it("after a window reload the store lists what the main process holds, with its vault in front", async () => {
    reportOf([WORK, CLINIC], WORK.id);
    await useVaultStore.getState().checkVaultStatus();
    expect(ids()).toEqual([["lineage-1", "personal", true], ["tv-1", "team", true]]);
    expect(legacy()).toEqual({ isUnlocked: true, vaultType: "personal", teamVaultId: null, lockedReason: null });
  });

  it("a soft-locked personal vault in front is listed with its reason and shown locked", async () => {
    reportOf([{ ...WORK, lockReason: "open_elsewhere" }], WORK.id);
    await useVaultStore.getState().checkVaultStatus();
    expect(useVaultStore.getState().openVaults).toMatchObject([{ id: "lineage-1", unlocked: false, lockedReason: "open_elsewhere" }]);
    expect(legacy()).toEqual({ isUnlocked: false, vaultType: "personal", teamVaultId: null, lockedReason: "open_elsewhere" });
  });

  it("a vault the main process no longer holds is dropped", async () => {
    reportOf([WORK, CLINIC], WORK.id);
    await useVaultStore.getState().refreshOpenVaults();
    reportOf([WORK], WORK.id);
    await useVaultStore.getState().refreshOpenVaults();
    expect(ids()).toEqual([["lineage-1", "personal", true]]);
  });

  it("an answer the main process cannot give leaves the list as it was", async () => {
    reportOf([WORK, CLINIC], WORK.id);
    await useVaultStore.getState().refreshOpenVaults();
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

    reportOf([WORK], WORK.id);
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
