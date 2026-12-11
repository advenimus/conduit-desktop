import { describe, expect, it } from "vitest";
import type { PanelVault } from "../panel-vaults";
import { parseVaultMenuAction, revealLabelFor, vaultMenuItems } from "../vault-menu";

const base: PanelVault = { key: "k", vaultId: null, kind: "personal", name: "Work", path: "/v/Work.conduit", teamVaultId: null, state: "open", lockedReason: null, front: false };
const ctx = { canRenameTeamVault: false, revealLabel: "Show in Finder" };
const ids = (vault: PanelVault, c = ctx) => vaultMenuItems(vault, c).filter((i) => i.type !== "separator").map((i) => i.id);

describe("the menu of one vault row", () => {
  it("an open personal vault: lock, rename, change password, show the file, close, remove", () => {
    expect(ids({ ...base, vaultId: "L1" })).toEqual(["lock", "rename", "change-password", "reveal", "close", "remove"]);
  });

  it("a locked personal vault: unlock, show the file, remove; nothing that needs it open", () => {
    expect(ids({ ...base, state: "locked" })).toEqual(["unlock", "reveal", "remove"]);
  });

  it("an open team vault: lock, vault settings, close, remove; rename only when the person may rename it", () => {
    const team: PanelVault = { ...base, kind: "team", vaultId: "tv-1", teamVaultId: "tv-1", path: null };
    expect(ids(team)).toEqual(["lock", "settings", "close", "remove"]);
    expect(ids(team, { ...ctx, canRenameTeamVault: true })).toEqual(["lock", "rename", "settings", "close", "remove"]);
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
    expect(items.map((i) => (i.type === "separator" ? "-" : i.id))).toEqual(["lock", "-", "rename", "change-password", "reveal", "-", "close", "remove"]);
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
