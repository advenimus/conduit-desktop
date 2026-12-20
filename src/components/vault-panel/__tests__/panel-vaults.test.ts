import { describe, expect, it } from "vitest";
import { panelVaults, vaultFileName } from "../panel-vaults";
import type { OpenVaultView } from "../../../stores/open-vault-list";

const personal = (id: string, path: string, extra: Partial<OpenVaultView> = {}): OpenVaultView => ({
  id, kind: "personal", name: null, teamId: null, path, unlocked: true, lockedReason: null, ...extra,
});
const team = (id: string, name: string, extra: Partial<OpenVaultView> = {}): OpenVaultView => ({
  id, kind: "team", name, teamId: "t1", path: null, unlocked: true, lockedReason: null, ...extra,
});

describe("vaultFileName", () => {
  it("names a vault file by its base name without .conduit, as the main process does", () => {
    expect(vaultFileName("/Users/me/Vaults/Home lab.conduit")).toBe("Home lab");
    expect(vaultFileName("C:\\Vaults\\Clinic.conduit")).toBe("Clinic");
    expect(vaultFileName("/v/my.conduit.old.conduit")).toBe("my.conduit.old");
    expect(vaultFileName("/v/.conduit")).toBe("Vault");
  });
});

describe("panelVaults", () => {
  it("gives every open vault its own section, personal before team, each by name, named as main names it", () => {
    const sections = panelVaults({
      openVaults: [
        personal("lin-A", "/v/Home lab.conduit", { displayName: "Home lab" }),
        personal("lin-B", "/v/Clients.conduit"),
        team("tv-1", "Northwind IT"),
      ],
      activeVaultId: "lin-B",
      recentVaults: [],
      teamVaults: [],
    });
    expect(sections.map((s) => [s.key, s.name, s.kind, s.state, s.front])).toEqual([
      ["lin-B", "Clients", "personal", "open", true],
      ["lin-A", "Home lab", "personal", "open", false],
      ["tv-1", "Northwind IT", "team", "open", false],
    ]);
  });

  it("keeps a vault in its place when it is locked and unlocked again, whatever order it was reopened in", () => {
    const teamVaults = [{ id: "tv-1", name: "Northwind Shared Ops" }];
    const recentVaults = ["/v/Northwind Infrastructure.conduit"];
    const order = (openVaults: OpenVaultView[]) =>
      panelVaults({ openVaults, activeVaultId: null, recentVaults, teamVaults }).map((s) => [s.name, s.state]);
    const mine = personal("lin-A", "/v/Northwind Infrastructure.conduit");
    const shared = team("tv-1", "Northwind Shared Ops");
    expect(order([mine, shared])).toEqual([["Northwind Infrastructure", "open"], ["Northwind Shared Ops", "open"]]);
    expect(order([shared])).toEqual([["Northwind Infrastructure", "locked"], ["Northwind Shared Ops", "open"]]);
    expect(order([shared, mine])).toEqual([["Northwind Infrastructure", "open"], ["Northwind Shared Ops", "open"]]);
  });

  it("lists recent files and team vaults that are not open as locked, in their places", () => {
    const sections = panelVaults({
      openVaults: [personal("lin-A", "/v/Home lab.conduit"), team("tv-1", "Northwind IT")],
      activeVaultId: "lin-A",
      recentVaults: ["/v/Home lab.conduit", "/v/Old servers.conduit"],
      teamVaults: [{ id: "tv-1", name: "Northwind IT" }, { id: "tv-2", name: "Birchwood Clinic" }],
    });
    expect(sections.map((s) => [s.name, s.state, s.vaultId, s.path, s.teamVaultId])).toEqual([
      ["Home lab", "open", "lin-A", "/v/Home lab.conduit", null],
      ["Old servers", "locked", null, "/v/Old servers.conduit", null],
      ["Birchwood Clinic", "locked", null, null, "tv-2"],
      ["Northwind IT", "open", "tv-1", null, "tv-1"],
    ]);
  });

  it("shows only the five most recent locked files, like the vault menu", () => {
    const recentVaults = ["a", "b", "c", "d", "e", "f"].map((n) => `/v/${n}.conduit`);
    const sections = panelVaults({ openVaults: [], activeVaultId: null, recentVaults, teamVaults: [] });
    expect(sections.map((s) => s.name)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("keeps a vault open on another device listed as open but not usable, with its reason", () => {
    const [section] = panelVaults({
      openVaults: [personal("lin-A", "/v/Home lab.conduit", { unlocked: false, lockedReason: "open_elsewhere" })],
      activeVaultId: "lin-A",
      recentVaults: [],
      teamVaults: [],
    });
    expect([section.state, section.lockedReason]).toEqual(["unavailable", "open_elsewhere"]);
  });

  it("names an open team vault the main process has not named yet by the team's list, else Team vault", () => {
    const sections = panelVaults({
      openVaults: [team("tv-1", "", { name: null }), team("tv-9", "", { name: null })],
      activeVaultId: "tv-1",
      recentVaults: [],
      teamVaults: [{ id: "tv-0", name: "Other" }, { id: "tv-1", name: "Northwind IT" }],
    });
    expect(sections.filter((s) => s.state === "open").map((s) => s.name)).toEqual(["Northwind IT", "Team vault"]);
  });

  it("names a locked team vault with no name Team vault, and gives locked vaults their own keys and kinds", () => {
    const sections = panelVaults({
      openVaults: [],
      activeVaultId: null,
      recentVaults: ["/v/Old.conduit"],
      teamVaults: [{ id: "tv-2", name: "" }],
    });
    expect(sections.map((s) => [s.key, s.kind, s.name, s.front])).toEqual([
      ["file:/v/Old.conduit", "personal", "Old", false],
      ["team:tv-2", "team", "Team vault", false],
    ]);
  });

  it("gives a team vault no file, even one not reported yet while a personal file is on screen", () => {
    const [section] = panelVaults({
      openVaults: [{ id: "unreported:team", kind: "team", name: "Clinic", teamId: null, unlocked: true, lockedReason: null }],
      activeVaultId: "unreported:team",
      recentVaults: [],
      teamVaults: [],
      currentVaultPath: "/v/Home lab.conduit",
    });
    expect([section.name, section.path]).toEqual(["Clinic", null]);
  });

  it("names a vault the main process has not reported yet by the file on screen", () => {
    const sections = panelVaults({
      openVaults: [{ id: "unreported:personal", kind: "personal", name: null, teamId: null, unlocked: true, lockedReason: null }],
      activeVaultId: "unreported:personal",
      recentVaults: [],
      teamVaults: [],
      currentVaultPath: "/v/Home lab.conduit",
    });
    expect(sections.map((s) => [s.name, s.state, s.front])).toEqual([["Home lab", "open", true]]);
  });
});
