import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import VaultPanel from "../../layout/VaultPanel";
import { useAuthStore } from "../../../stores/authStore";
import { useEntryStore } from "../../../stores/entryStore";
import { useTeamStore } from "../../../stores/teamStore";
import { useTierStore } from "../../../stores/tierStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useTrustStore } from "../../../stores/trustStore";
import { useStartupVaultStore } from "../../../stores/startupVaultStore";
import type { OpenVaultsReport } from "../../../stores/open-vault-list";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});
vi.mock("../../../lib/openHome", () => ({ openHome: vi.fn() }));
vi.mock("../../../utils/contextMenu", () => ({ showContextMenu: vi.fn(async () => null) }));
import { showContextMenu } from "../../../utils/contextMenu";

const REPORT: OpenVaultsReport = {
  activeId: "lin-home",
  vaults: [
    { id: "lin-home", kind: "personal", name: null, teamId: null, lockReason: null, path: "/v/Home lab.conduit", displayName: "Home lab" },
    { id: "lin-clients", kind: "personal", name: null, teamId: null, lockReason: null, path: "/v/Clients.conduit", displayName: "Clients" },
    { id: "tv-north", kind: "team", name: "Northwind IT", teamId: "t1", lockReason: null, path: null, displayName: "Northwind IT" },
  ],
};

const calls: Array<[string, Record<string, unknown> | undefined]> = [];
const sent = (channel: string) => calls.filter(([c]) => c === channel).map(([, a]) => a);

let report: OpenVaultsReport = REPORT;
let recent: string[] = [];
let hidden: string[] = [];

function electronInvoke(channel: string, args?: Record<string, unknown>): unknown {
  calls.push([channel, args]);
  switch (channel) {
    case "entry_list":
    case "folder_list":
      return [];
    case "open_vaults_list":
    case "open_vaults_activate":
      return report;
    case "vault_close":
    case "vault_lock_one":
      report = { ...report, vaults: report.vaults.filter((v) => v.id !== args?.vaultId), activeId: null };
      return true;
    case "vault_remove_from_list": {
      report = { ...report, vaults: report.vaults.filter((v) => v.id !== args?.vaultId), activeId: null };
      if (typeof args?.path === "string") recent = recent.filter((p) => p !== args.path);
      if (typeof args?.teamVaultId === "string") hidden = [...hidden, args.teamVaultId];
      return { recentVaults: recent, hiddenTeamVaults: hidden };
    }
    case "settings_get":
      return { recent_vaults: recent, hidden_team_vaults: hidden };
    case "vault_lock_chats_in_use":
      return { chats: [] };
    default:
      return null;
  }
}

const TEAM_VAULTS = [
  { id: "tv-north", team_id: "t1", name: "Northwind IT", description: null, created_by: "u", member_count: 2, created_at: "", updated_at: "" },
  { id: "tv-birch", team_id: "t1", name: "Birchwood Clinic", description: null, created_by: "u", member_count: 2, created_at: "", updated_at: "" },
];

async function setup(initial: OpenVaultsReport = REPORT) {
  calls.length = 0;
  report = initial;
  recent = ["/v/Home lab.conduit", "/v/Clients.conduit", "/v/Old servers.conduit"];
  hidden = [];
  vi.mocked(showContextMenu).mockReset();
  vi.mocked(showContextMenu).mockResolvedValue(null);
  vi.stubGlobal("electron", { invoke: vi.fn(async (c: string, a?: Record<string, unknown>) => electronInvoke(c, a)), on: vi.fn(() => () => undefined) });
  useAuthStore.setState({ user: null, authMode: "local", isTeamMember: true } as never);
  useTeamStore.setState({
    team: { id: "t1" },
    teamVaults: TEAM_VAULTS,
    myRole: "member",
    myVaultRole: null,
    pendingInvitations: [],
    checkInvitations: vi.fn(async () => undefined),
    canCreate: () => true,
    getEffectiveRole: () => "editor",
    loadMyVaultRole: vi.fn(async () => undefined),
    loadFolderPermissions: vi.fn(async () => undefined),
  } as never);
  useTierStore.setState({ trialEligible: false, isTrialing: false, lockedEntryIds: new Set(), maxConnections: -1 } as never);
  useEntryStore.setState({ entries: [], hiddenEntries: [], folders: [], byVault: {}, shownVaultId: null, selectedEntryIds: new Set(), selectionVaultId: null } as never);
  useTrustStore.setState({ trusted: [], asking: null, teamAllowed: [] });
  useStartupVaultStore.setState({ status: null });
  useVaultStore.setState({ openVaults: [], activeVaultId: null, hiddenTeamVaults: [], autoConnectError: null } as never);
  await useVaultStore.getState().refreshOpenVaults();
  useVaultStore.setState({ recentVaults: [...recent], currentVaultPath: "/v/Home lab.conduit", loadCredentials: vi.fn(async () => undefined) } as never);
  render(<VaultPanel placement="pane" />);
  await waitFor(() => expect(document.querySelector("[data-cv-vault-section]")).toBeTruthy());
}

const sections = () => [...document.querySelectorAll<HTMLElement>("[data-cv-vault-section]")];
const sectionOf = (name: string) => sections().find((s) => s.getAttribute("data-cv-vault-name") === name)!;
const names = () => sections().map((s) => [s.getAttribute("data-cv-vault-name"), s.getAttribute("data-cv-vault-state")]);
const lastMenuCall = () => {
  const all = vi.mocked(showContextMenu).mock.calls;
  return all[all.length - 1];
};
const menuIds = () => (lastMenuCall()?.[2] ?? []).filter((i) => i.type !== "separator").map((i) => i.id);

/** Chooses `id` in the next menu that opens. */
function choose(id: string) {
  vi.mocked(showContextMenu).mockResolvedValueOnce(id);
}

async function rightClick(name: string) {
  await act(async () => {
    fireEvent.contextMenu(sectionOf(name).querySelector("[data-cv-vault-head]")!);
  });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the menu of a vault row in the Vaults panel", () => {
  it("offers Rename for a team vault only to an admin of its team, as the server allows", async () => {
    const front = { ...REPORT, activeId: "tv-north" };
    await setup(front);
    const renames = async (state: object) => {
      act(() => useTeamStore.setState(state as never));
      await rightClick("Northwind IT");
      return menuIds().includes("rename");
    };
    expect(await renames({ myRole: "admin" })).toBe(true);
    expect(await renames({ myRole: "member", myVaultRole: "admin" })).toBe(false);
    expect(await renames({ myRole: null, myVaultRole: "admin" })).toBe(false);
    expect(await renames({ team: { id: "t2" }, myRole: "admin", myVaultRole: "admin" })).toBe(false);
  });

  it("opens on right-click with the items of that row", async () => {
    await setup();
    await rightClick("Clients");
    expect(menuIds()).toEqual(["lock", "rename", "change-password", "settings", "reveal", "close", "remove"]);
    await rightClick("Old servers");
    expect(menuIds()).toEqual(["unlock", "reveal", "remove"]);
    await rightClick("Birchwood Clinic");
    expect(menuIds()).toEqual(["unlock", "remove"]);
    await rightClick("Northwind IT");
    expect(menuIds()).toEqual(["lock", "settings", "members", "close", "remove"]);
  });

  it("opens the same menu from the ... button, anchored under the button", async () => {
    await setup();
    await act(async () => {
      fireEvent.click(within(sectionOf("Clients")).getByRole("button", { name: "More actions: Clients" }));
    });
    expect(menuIds()).toEqual(["lock", "rename", "change-password", "settings", "reveal", "close", "remove"]);
    expect(lastMenuCall()?.[3]).toEqual({ anchorRight: true });
  });

  it("Close vault locks and closes the vault of the row, not the vault in front", async () => {
    await setup();
    expect(useVaultStore.getState().activeVaultId).toBe("lin-home");
    choose("close");
    await rightClick("Clients");
    await waitFor(() => expect(sent("vault_close")).toEqual([{ vaultId: "lin-clients" }]));
    await waitFor(() => expect(names()).toContainEqual(["Clients", "locked"]));
    expect(names().filter(([, state]) => state === "open").map(([n]) => n)).toEqual(["Home lab", "Northwind IT"]);
  });

  it("Close vault works on the vault in front too, and a locked row is left behind", async () => {
    await setup();
    choose("close");
    await rightClick("Home lab");
    await waitFor(() => expect(sent("vault_close")).toEqual([{ vaultId: "lin-home" }]));
    await waitFor(() => expect(names()).toContainEqual(["Home lab", "locked"]));
  });

  it("shows the no-vault block once the last open vault is closed, with its two buttons", async () => {
    await setup({ activeId: "lin-home", vaults: [REPORT.vaults[0]] });
    expect(document.querySelector("[data-cv-vault-empty]")).toBeNull();
    choose("close");
    await rightClick("Home lab");
    await waitFor(() => expect(document.querySelector("[data-cv-no-vault]")).toBeTruthy());
    const empty = document.querySelector<HTMLElement>("[data-cv-no-vault]")!;
    expect(within(empty).getByText("Open or create a vault to get started")).toBeTruthy();
    const opened = vi.fn();
    const created = vi.fn();
    document.addEventListener("conduit:open-vault", opened);
    document.addEventListener("conduit:new-vault", created);
    fireEvent.click(within(empty).getByRole("button", { name: "Open vault file" }));
    fireEvent.click(within(empty).getByRole("button", { name: "New vault" }));
    document.removeEventListener("conduit:open-vault", opened);
    document.removeEventListener("conduit:new-vault", created);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(created).toHaveBeenCalledTimes(1);
    expect(names()).toContainEqual(["Home lab", "locked"]);
  });

  it("shows the startup connect error above the no-vault block, and Retry connects the team vault again", async () => {
    await setup({ activeId: null, vaults: [] });
    expect(document.querySelector("[data-cv-auto-connect-error]")).toBeNull();
    act(() => useVaultStore.setState({ autoConnectError: "Could not reach the server" }));
    const error = document.querySelector<HTMLElement>("[data-cv-auto-connect-error]")!;
    expect(within(error).getByText("Could not reach the server")).toBeTruthy();
    expect(error.compareDocumentPosition(document.querySelector("[data-cv-no-vault]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => {
      fireEvent.click(within(error).getByRole("button", { name: "Retry" }));
    });
    expect(useVaultStore.getState().autoConnectError).toBeNull();
  });

  it("Vault settings... on a row opens Settings on that vault, not the one in front", async () => {
    await setup();
    const opened: unknown[] = [];
    const record = (e: Event) => opened.push((e as CustomEvent).detail);
    document.addEventListener("conduit:settings", record);
    choose("settings");
    await rightClick("Clients");
    document.removeEventListener("conduit:settings", record);
    expect(opened).toEqual([{ tab: "security", vaultId: "lin-clients" }]);
    expect(useVaultStore.getState().activeVaultId).toBe("lin-home");
  });

  it("Members and access... on a team row opens the team vault's members", async () => {
    await setup();
    const opened = vi.fn();
    document.addEventListener("conduit:vault-settings", opened);
    choose("members");
    await rightClick("Northwind IT");
    await waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
    document.removeEventListener("conduit:vault-settings", opened);
    expect((opened.mock.calls[0][0] as CustomEvent).detail).toEqual({ tab: "members" });
  });

  it("offers Open at startup once the startup list is read, and a startup row carries the Startup tag", async () => {
    const status = { platform: "darwin", store: { usable: true, reason: "ok", storeName: "Keychain" }, startupVaults: [{ kind: "personal", path: "/v/Clients.conduit" }], savedPaths: [], onVaultIds: [] };
    await setup();
    vi.stubGlobal("electron", { invoke: vi.fn(async (c: string, a?: Record<string, unknown>) => (c === "auto_unlock_status" ? status : electronInvoke(c, a))), on: vi.fn(() => () => undefined) });
    await rightClick("Clients");
    expect(menuIds()).toContain("stop");
    expect(menuIds()).not.toContain("start");
    await rightClick("Home lab");
    expect(menuIds()).toContain("start");
    expect(within(sectionOf("Clients")).getByText("Startup")).toBeTruthy();
    expect(within(sectionOf("Home lab")).queryByText("Startup")).toBeNull();
  });

  it("Remove from list asks first, says the file is not deleted, and names the vault it removes", async () => {
    await setup();
    choose("remove");
    await rightClick("Clients");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/not deleted/)).toBeTruthy();
    expect(sent("vault_remove_from_list")).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(sent("vault_remove_from_list")).toEqual([]);
    choose("remove");
    await rightClick("Clients");
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(sent("vault_remove_from_list")).toEqual([{ vaultId: "lin-clients", path: "/v/Clients.conduit", teamVaultId: null }]));
    await waitFor(() => expect(names().map(([n]) => n)).not.toContain("Clients"));
  });

  it("removes a locked personal row by its file, and a locked team row by its team vault id; the team row stays gone", async () => {
    await setup();
    choose("remove");
    await rightClick("Old servers");
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(sent("vault_remove_from_list")).toContainEqual({ vaultId: null, path: "/v/Old servers.conduit", teamVaultId: null }));
    choose("remove");
    await rightClick("Birchwood Clinic");
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(sent("vault_remove_from_list")).toContainEqual({ vaultId: null, path: null, teamVaultId: "tv-birch" }));
    await waitFor(() => expect(names().map(([n]) => n)).not.toContain("Birchwood Clinic"));
    expect(names().map(([n]) => n)).not.toContain("Old servers");
  });

  it("Show in Finder names the file of the row", async () => {
    await setup();
    choose("reveal");
    await rightClick("Old servers");
    await waitFor(() => expect(sent("vault_reveal_file")).toEqual([{ path: "/v/Old servers.conduit" }]));
  });

  it("Rename opens the dialog for the vault of the row and renames that vault", async () => {
    await setup();
    choose("rename");
    await rightClick("Clients");
    const dialog = await screen.findByRole("dialog");
    const field = within(dialog).getByPlaceholderText("Enter new vault name") as HTMLInputElement;
    expect(field.value).toBe("Clients");
    fireEvent.change(field, { target: { value: "Customers" } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    });
    expect(sent("vault_rename")).toEqual([{ vaultId: "lin-clients", newName: "Customers" }]);
  });

  it("Change password opens the dialog for the vault of the row", async () => {
    await setup();
    choose("change-password");
    await rightClick("Clients");
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("Enter current password"), { target: { value: "old-password-1" } });
    fireEvent.change(within(dialog).getByPlaceholderText("Enter new password"), { target: { value: "new-password-1" } });
    fireEvent.change(within(dialog).getByPlaceholderText("Confirm new password"), { target: { value: "new-password-1" } });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Change password" }));
    });
    expect(sent("vault_change_password")).toEqual([expect.objectContaining({ vaultId: "lin-clients" })]);
  });

  it("does not list a hidden team vault while it is locked, but lists it when it is open", async () => {
    await setup();
    expect(names().map(([n]) => n)).toContain("Birchwood Clinic");
    act(() => useVaultStore.setState({ hiddenTeamVaults: ["tv-birch", "tv-north"] }));
    expect(names().map(([n]) => n)).not.toContain("Birchwood Clinic");
    expect(names()).toContainEqual(["Northwind IT", "open"]);
  });
});

describe("when the team vaults could not be read", () => {
  it("says so once, with an open vault or with none, unless the startup vault's own error does", async () => {
    await setup();
    act(() => useTeamStore.setState({ teamVaults: [], teamVaultsFailed: true }));
    expect(screen.getAllByText("Couldn't load your team vaults.")).toHaveLength(1);
    act(() => useVaultStore.setState({ openVaults: [], activeVaultId: null }));
    expect(screen.getAllByText("Couldn't load your team vaults.")).toHaveLength(1);
    act(() => useVaultStore.setState({ autoConnectError: "Conduit couldn't reconnect to your team vault." }));
    expect(screen.queryByText("Couldn't load your team vaults.")).toBeNull();
    act(() => useTeamStore.setState({ teamVaultsFailed: false }));
  });
});
