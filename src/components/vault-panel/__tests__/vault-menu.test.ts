import { describe, expect, it } from "vitest";
import type { PanelVault } from "../panel-vaults";
import { parseVaultMenuAction, revealLabelFor, vaultMenuItems, type VaultMenuContext } from "../vault-menu";

const base: PanelVault = { key: "k", vaultId: null, kind: "personal", name: "Work", path: "/v/Work.conduit", teamVaultId: null, state: "open", lockedReason: null, front: false };
const ctx: VaultMenuContext = { canRenameTeamVault: false, revealLabel: "Show in Finder" };
const ids = (vault: PanelVault, c = ctx) => vaultMenuItems(vault, c).filter((i) => i.type !== "separator").map((i) => i.id);

describe("the menu of one vault row", () => {
  it("an open personal vault: lock, rename, change password, vault settings, show the file, close, remove", () => {
    expect(ids({ ...base, vaultId: "L1" })).toEqual(["lock", "rename", "change-password", "settings", "reveal", "close", "remove"]);
  });

  it("a locked personal vault: unlock, show the file, remove; nothing that needs it open", () => {
    expect(ids({ ...base, state: "locked" })).toEqual(["unlock", "reveal", "remove"]);
  });

  it("an open team vault: lock, vault settings, members and access, close, remove; rename only when the person may rename it", () => {
    const team: PanelVault = { ...base, kind: "team", vaultId: "tv-1", teamVaultId: "tv-1", path: null };
    expect(ids(team)).toEqual(["lock", "settings", "members", "close", "remove"]);
    expect(ids(team, { ...ctx, canRenameTeamVault: true })).toEqual(["lock", "rename", "settings", "members", "close", "remove"]);
  });

  it("labels the settings and members items", () => {
    const team: PanelVault = { ...base, kind: "team", vaultId: "tv-1", teamVaultId: "tv-1", path: null };
    const labels = vaultMenuItems(team, ctx).flatMap((i) => (i.type === "separator" ? [] : [[i.id, i.label]]));
    expect(labels).toContainEqual(["settings", "Vault settings..."]);
    expect(labels).toContainEqual(["members", "Members and access..."]);
  });

  it("offers Open at startup, or Stop opening at startup, only when the startup list is known", () => {
    const open: PanelVault = { ...base, vaultId: "L1" };
    expect(ids(open)).not.toContain("start");
    expect(ids(open)).not.toContain("stop");
    expect(ids(open, { ...ctx, opensAtStartup: false })).toContain("start");
    expect(ids(open, { ...ctx, opensAtStartup: true })).toContain("stop");
    expect(ids(open, { ...ctx, opensAtStartup: true })).not.toContain("start");
    const locked: PanelVault = { ...base, state: "locked" };
    expect(ids(locked, { ...ctx, opensAtStartup: false })).toEqual(["unlock", "reveal", "start", "remove"]);
    const lockedTeam: PanelVault = { ...base, kind: "team", vaultId: null, teamVaultId: "tv-1", path: null, state: "locked" };
    expect(ids(lockedTeam, { ...ctx, opensAtStartup: true })).toEqual(["unlock", "stop", "remove"]);
  });

  it("a vault held but locked by another device still offers its settings only when usable", () => {
    expect(ids({ ...base, vaultId: "L1", state: "unavailable", lockedReason: "open_elsewhere" })).not.toContain("settings");
  });

  it("reads the settings, members, start and stop ids", () => {
    for (const id of ["settings", "members", "start", "stop"]) expect(parseVaultMenuAction(id)).toBe(id);
  });

  it("a locked team vault: unlock and remove", () => {
    expect(ids({ ...base, kind: "team", vaultId: null, teamVaultId: "tv-1", path: null, state: "locked" })).toEqual(["unlock", "remove"]);
  });

  it("a vault held but locked by another device: lock, show the file, close, remove; no rename or password change", () => {
    expect(ids({ ...base, vaultId: "L1", state: "unavailable", lockedReason: "open_elsewhere" })).toEqual(["lock", "reveal", "close", "remove"]);
  });

  it("a vault the main process has not named yet only offers its file", () => {
    expect(ids({ ...base, vaultId: "unreported:/v/Work.conduit" })).toEqual(["reveal"]);
  });

  it("groups the items with separators and shows the removal as a danger item", () => {
    const items = vaultMenuItems({ ...base, vaultId: "L1" }, ctx);
    expect(items.map((i) => (i.type === "separator" ? "-" : i.id))).toEqual(["lock", "-", "rename", "change-password", "settings", "reveal", "-", "close", "remove"]);
    expect(items.find((i) => i.id === "remove")?.variant).toBe("danger");
  });

  it("reads only its own action ids, and names the file manager for the platform", () => {
    expect(parseVaultMenuAction("close")).toBe("close");
    expect(parseVaultMenuAction("sep1")).toBeNull();
    expect(parseVaultMenuAction(null)).toBeNull();
    expect(revealLabelFor("MacIntel")).toBe("Show in Finder");
    expect(revealLabelFor("Win32")).toBe("Show in File Explorer");
    expect(revealLabelFor("Linux x86_64")).toBe("Show in file manager");
  });
});
