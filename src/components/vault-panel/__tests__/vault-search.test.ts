import { describe, expect, it } from "vitest";
import type { EntryMeta } from "../../../types/entry";
import type { PanelVault } from "../panel-vaults";
import { searchVaults, skippedNote } from "../vault-search";

const vault = (name: string, state: PanelVault["state"], vaultId: string | null = state === "locked" ? null : name): PanelVault => ({
  key: vaultId ?? `file:${name}`, vaultId, kind: "personal", name, path: null, teamVaultId: null, state, lockedReason: null, front: false,
});
const entry = (id: string, name: string, extra: Partial<EntryMeta> = {}) => ({ id, name, host: null, username: null, is_favorite: false, ...extra }) as unknown as EntryMeta;

const ENTRIES: Record<string, EntryMeta[]> = {
  Personal: [entry("p1", "nas-01", { host: "10.0.0.5" }), entry("p2", "Router admin")],
  "Northwind IT": [entry("n1", "hd-backup", { is_favorite: true }), entry("n2", "Harbor firewall", { username: "nas-admin" })],
};
const entriesOf = (id: string) => ENTRIES[id] ?? [];

describe("searchVaults", () => {
  it("searches every open vault and names the vault of each hit", () => {
    const found = searchVaults([vault("Personal", "open"), vault("Northwind IT", "open")], entriesOf, "NAS", false);
    expect(found.results.map((r) => [r.vault.name, r.hits.map((h) => h.id)])).toEqual([
      ["Personal", ["p1"]],
      ["Northwind IT", ["n2"]],
    ]);
    expect(found.searched).toBe(2);
    expect(found.skipped).toEqual([]);
  });

  it("matches the host and the user name as the tree's search does", () => {
    const found = searchVaults([vault("Personal", "open")], entriesOf, "10.0.0", false);
    expect(found.results[0].hits.map((h) => h.id)).toEqual(["p1"]);
  });

  it("skips locked vaults and vaults open on another device, and says so", () => {
    const old = vault("Old servers", "locked");
    const away = vault("Clinic", "unavailable");
    const found = searchVaults([vault("Personal", "open"), old, away], entriesOf, "router", false);
    expect(found.results.map((r) => r.vault.name)).toEqual(["Personal"]);
    expect(found.searched).toBe(1);
    expect(found.skipped.map((s) => s.name)).toEqual(["Old servers", "Clinic"]);
  });

  it("leaves out vaults with no hit", () => {
    const found = searchVaults([vault("Personal", "open"), vault("Northwind IT", "open")], entriesOf, "backup", false);
    expect(found.results.map((r) => r.vault.name)).toEqual(["Northwind IT"]);
  });

  it("keeps only favorites while the favorites filter is on", () => {
    const found = searchVaults([vault("Personal", "open"), vault("Northwind IT", "open")], entriesOf, "", true);
    expect(found.results.map((r) => [r.vault.name, r.hits.map((h) => h.id)])).toEqual([["Northwind IT", ["n1"]]]);
  });
});

describe("skippedNote", () => {
  it("says nothing when no vault was skipped", () => {
    expect(skippedNote([])).toBeNull();
  });

  it("names one locked vault", () => {
    expect(skippedNote([vault("Old servers", "locked")])).toBe("Old servers is locked, so it was not searched.");
  });

  it("names several locked vaults", () => {
    expect(skippedNote([vault("A", "locked"), vault("B", "locked"), vault("C", "unavailable")])).toBe(
      "3 locked vaults were not searched: A, B and C.",
    );
  });
});
