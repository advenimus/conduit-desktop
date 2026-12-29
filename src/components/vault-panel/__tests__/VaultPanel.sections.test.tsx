import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Dialog } from "@conduit/design-system";
import VaultPanel from "../../layout/VaultPanel";
import { useAuthStore } from "../../../stores/authStore";
import { useEntryStore } from "../../../stores/entryStore";
import { useTeamStore } from "../../../stores/teamStore";
import { useTierStore } from "../../../stores/tierStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useStartupVaultStore } from "../../../stores/startupVaultStore";
import { announceUnlockDismissed } from "../../../lib/unlockDismissed";
import { useShellStore } from "../../../stores/shellStore";
import { useTrustStore } from "../../../stores/trustStore";
import { resetPanelSettings, setAddressOnRight } from "../panelSettings";
import type { OpenVaultsReport } from "../../../stores/open-vault-list";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});
vi.mock("../../../lib/openHome", () => ({ openHome: vi.fn() }));
vi.mock("../../../utils/contextMenu", () => ({ showContextMenu: vi.fn(async () => null) }));

const REPORT: OpenVaultsReport = {
  activeId: "lin-home",
  vaults: [
    { id: "lin-home", kind: "personal", name: null, teamId: null, lockReason: null, path: "/v/Home lab.conduit", displayName: "Home lab" },
    { id: "lin-clients", kind: "personal", name: null, teamId: null, lockReason: null, path: "/v/Clients.conduit", displayName: "Clients" },
    { id: "tv-north", kind: "team", name: "Northwind IT", teamId: "t1", lockReason: null, path: null, displayName: "Northwind IT" },
  ],
};

const LISTS: Record<string, unknown[]> = {
  "lin-home": [{ id: "h1", name: "nas-01", entry_type: "ssh", host: "10.0.0.5" }],
  "lin-clients": [{ id: "c1", name: "nas-backup", entry_type: "ssh" }, { id: "c2", name: "Router admin", entry_type: "web" }],
  "tv-north": [{ id: "n1", name: "hd-backup", entry_type: "ssh" }],
};

const calls: Array<[string, Record<string, unknown> | undefined]> = [];
const sent = (channel: string) => calls.filter(([c]) => c === channel).map(([, a]) => a);

function electronInvoke(channel: string, args?: Record<string, unknown>): unknown {
  calls.push([channel, args]);
  switch (channel) {
    case "entry_list":
      return (LISTS[args?.vaultId as string] ?? []).map((e, i) => ({ folder_id: null, parent_entry_id: null, sort_order: i, is_favorite: false, created_at: "2026-01-01", config: {}, ...(e as object) }));
    case "folder_list":
      return [];
    case "open_vaults_list":
    case "open_vaults_activate":
      return REPORT;
    case "vault_open":
      return { filePath: args?.filePath, exists: true, unlocked: false };
    case "settings_get":
      return { recent_vaults: [] };
    case "identity_key_exists":
      return true;
    default:
      return null;
  }
}

async function setup() {
  calls.length = 0;
  vi.stubGlobal("electron", { invoke: vi.fn(async (c: string, a?: Record<string, unknown>) => electronInvoke(c, a)), on: vi.fn(() => () => undefined) });
  useAuthStore.setState({ user: null, authMode: "local", isTeamMember: true } as never);
  useTeamStore.setState({
    team: { id: "t1" },
    teamVaults: [
      { id: "tv-north", team_id: "t1", name: "Northwind IT", description: null, created_by: "u", member_count: 2, created_at: "", updated_at: "" },
      { id: "tv-birch", team_id: "t1", name: "Birchwood Clinic", description: null, created_by: "u", member_count: 2, created_at: "", updated_at: "" },
    ],
    myRole: "member",
    pendingInvitations: [],
    checkInvitations: vi.fn(async () => undefined),
    canCreate: () => true,
    getEffectiveRole: () => "editor",
    loadMyVaultRole: vi.fn(async () => undefined),
    loadFolderPermissions: vi.fn(async () => undefined),
  } as never);
  useTierStore.setState({ trialEligible: false, isTrialing: false, lockedEntryIds: new Set(), maxConnections: -1 } as never);
  useEntryStore.setState({ entries: [], hiddenEntries: [], folders: [], byVault: {}, shownVaultId: null, selectedEntryIds: new Set(), selectionVaultId: null } as never);
  useVaultStore.setState({ openVaults: [], activeVaultId: null } as never);
  await useVaultStore.getState().refreshOpenVaults();
  useVaultStore.setState({ recentVaults: ["/v/Home lab.conduit", "/v/Old servers.conduit"], currentVaultPath: "/v/Home lab.conduit", loadCredentials: vi.fn(async () => undefined) } as never);
  render(<VaultPanel placement="pane" />);
  await waitFor(() => expect(screen.getByText("hd-backup")).toBeTruthy());
}

const sections = () => [...document.querySelectorAll<HTMLElement>("[data-cv-vault-section]")];
const sectionOf = (name: string) => sections().find((s) => s.getAttribute("data-cv-vault-name") === name)!;
const search = (q: string) => fireEvent.change(screen.getByPlaceholderText("Search all open vaults"), { target: { value: q } });

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Vaults panel with several vaults", () => {
  it("shows one section per vault, open or locked: personal vaults, then team vaults, each by name", async () => {
    await setup();
    expect(sections().map((s) => [s.getAttribute("data-cv-vault-name"), s.getAttribute("data-cv-vault-state")])).toEqual([
      ["Clients", "open"],
      ["Home lab", "open"],
      ["Old servers", "locked"],
      ["Birchwood Clinic", "locked"],
      ["Northwind IT", "open"],
    ]);
  });

  it("gives several personal vaults each their own section with their own entries", async () => {
    await setup();
    expect(within(sectionOf("Home lab")).getByText("nas-01")).toBeTruthy();
    expect(within(sectionOf("Clients")).getByText("nas-backup")).toBeTruthy();
    expect(within(sectionOf("Clients")).queryByText("nas-01")).toBeNull();
    expect(within(sectionOf("Northwind IT")).getByText("hd-backup")).toBeTruthy();
  });

  it("draws every vault as a tray of its own, 8px apart and with no lines between them", async () => {
    await setup();
    const trays = sections().map((s) => s.firstElementChild!);
    for (const tray of trays) expect(tray).toHaveClass("bg-tray", "rounded-tray");
    expect(document.querySelector("[data-cv-vault-sections]")).toHaveClass("flex-col", "gap-2");
    for (const section of sections()) expect(section.parentElement!.className).not.toMatch(/border|divide/);
  });

  it("says under each open vault how many entries it holds, and nothing under a locked one", async () => {
    await setup();
    const counts = sections().map((s) => [s.getAttribute("data-cv-vault-name"), s.querySelector("[data-cv-vault-count]")?.textContent ?? null]);
    expect(counts).toEqual([["Clients", "2 entries"], ["Home lab", "1 entry"], ["Old servers", null], ["Birchwood Clinic", null], ["Northwind IT", "1 entry"]]);
  });

  it("marks each vault open or locked with one lock control, greys a locked vault and offers Unlock instead of Lock", async () => {
    await setup();
    const old = sectionOf("Old servers");
    expect(old.querySelector("[data-cv-vault-lock-state]")!.textContent).toBe("Locked");
    expect(old.querySelector("[data-cv-vault-lock-state]")!.className).toContain("sr-only");
    expect(old.querySelector("[data-cv-vault-head]")!.className).toContain("text-ink-muted");
    expect(within(old).getByRole("button", { name: "Unlock" })).toBeTruthy();
    expect(within(old).queryByRole("button", { name: /^Lock / })).toBeNull();
    expect(old.querySelector("[data-cv-vault-body]")).toBeNull();
    const clients = sectionOf("Clients");
    expect(clients.querySelector("[data-cv-vault-lock-state]")!.textContent).toBe("Open");
    expect(within(clients).getByRole("button", { name: "Lock Clients" })).toBeTruthy();
    expect(clients.querySelector("[data-cv-vault-toggle]")!.querySelectorAll("svg")).toHaveLength(1);
  });

  it("marks each open personal vault that unlocks by itself on this computer, and no other", async () => {
    useStartupVaultStore.setState({ status: { onVaultIds: ["lin-home"] } } as never);
    await setup();
    const marked = [...document.querySelectorAll("[data-cv-auto-unlock-indicator]")];
    useStartupVaultStore.setState({ status: null } as never);
    expect(marked.map((m) => m.closest("[data-cv-vault-section]")!.getAttribute("data-cv-vault-name"))).toEqual(["Home lab"]);
    expect(marked[0].textContent).toBe("Open. Unlocks automatically on this computer");
    const lock = within(sectionOf("Home lab")).getByRole("button", { name: "Lock Home lab" });
    expect(lock.getAttribute("title")).toBe("Lock. Unlocks automatically on this computer");
  });

  it("marks trusted vaults, open or locked, and offers Not trusted only on open personal vaults", async () => {
    useTrustStore.setState({
      trusted: [
        { vaultId: "lin-home", kind: "personal", path: "/v/Home lab.conduit", grantedAt: 1, accountId: null, usedAt: null },
        { vaultId: "lin-old", kind: "personal", path: "/v/Old servers.conduit", grantedAt: 2, accountId: null, usedAt: null },
      ],
      asking: null,
    });
    await setup();
    const marks = sections().map((s) => [s.getAttribute("data-cv-vault-name"), s.querySelector("[data-cv-vault-trust]")!.getAttribute("data-cv-vault-trust")]);
    expect(marks).toEqual([
      ["Clients", "untrusted"],
      ["Home lab", "trusted"],
      ["Old servers", "trusted"],
      ["Birchwood Clinic", ""],
      ["Northwind IT", ""],
    ]);
  });

  it("asks for the master password from Not trusted, and ends trust in one click on the badge", async () => {
    useTrustStore.setState({ trusted: [{ vaultId: "lin-old", kind: "personal", path: "/v/Old servers.conduit", grantedAt: 2, accountId: null, usedAt: null }], asking: null });
    await setup();
    fireEvent.click(within(sectionOf("Clients")).getByRole("button", { name: "Agents ask first" }));
    expect(useTrustStore.getState().asking).toEqual({ vaultId: "lin-clients", name: "Clients", kind: "personal" });
    await act(async () => {
      fireEvent.click(within(sectionOf("Old servers")).getByRole("button", { name: /^Trusted/ }));
    });
    expect(sent("vault_trust_remove")).toEqual([{ vaultId: "lin-old" }]);
    useTrustStore.setState({ trusted: [], asking: null });
  });

  it("offers Not trusted on an open team vault while its team admin allows agent trust, and asks with no password", async () => {
    useTrustStore.setState({ trusted: [], asking: null, teamAllowed: ["tv-north"] });
    await setup();
    expect(sectionOf("Northwind IT").querySelector("[data-cv-vault-trust]")!.getAttribute("data-cv-vault-trust")).toBe("untrusted");
    fireEvent.click(within(sectionOf("Northwind IT")).getByRole("button", { name: "Agents ask first" }));
    expect(useTrustStore.getState().asking).toEqual({ vaultId: "tv-north", name: "Northwind IT", kind: "team" });
    useTrustStore.setState({ trusted: [], asking: null, teamAllowed: [] });
  });

  it("locks one vault from its section", async () => {
    await setup();
    await act(async () => {
      fireEvent.click(within(sectionOf("Clients")).getByRole("button", { name: "Lock Clients" }));
    });
    expect(sent("vault_lock_one")).toEqual([{ vaultId: "lin-clients" }]);
  });

  it("unlocks a locked personal vault with its own unlock screen (password or Touch ID)", async () => {
    await setup();
    const asked = vi.fn();
    document.addEventListener("conduit:unlock-vault", asked);
    await act(async () => {
      fireEvent.click(within(sectionOf("Old servers")).getByRole("button", { name: "Unlock" }));
    });
    document.removeEventListener("conduit:unlock-vault", asked);
    expect(sent("vault_open")).toEqual([{ filePath: "/v/Old servers.conduit" }]);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("unlocks a locked team vault with the team unlock", async () => {
    await setup();
    const asked = vi.fn();
    const listener = (e: Event) => asked((e as CustomEvent).detail);
    document.addEventListener("conduit:team-vault-unlock", listener);
    await act(async () => {
      fireEvent.click(within(sectionOf("Birchwood Clinic")).getByRole("button", { name: "Unlock" }));
    });
    document.removeEventListener("conduit:team-vault-unlock", listener);
    expect(asked).toHaveBeenCalledWith({ id: "tv-birch", name: "Birchwood Clinic" });
  });

  it("names the vault in front on the header buttons, and says how many vaults the footer count covers", async () => {
    await setup();
    expect(screen.getByRole("button", { name: "New entry" }).title).toBe("New entry in Home lab (Ctrl+E)");
    expect(screen.getByRole("button", { name: "New folder" }).title).toBe("New folder in Home lab (Ctrl+Shift+N)");
    const footer = document.querySelector("[data-cv-sidebar-footer]") as HTMLElement;
    expect(footer.textContent).toMatch(/\d+ entries in \d+ vaults/);
  });

  it("collapses a section and keeps it collapsed", async () => {
    await setup();
    fireEvent.click(sectionOf("Clients").querySelector("[data-cv-vault-toggle]")!);
    expect(within(sectionOf("Clients")).queryByText("nas-backup")).toBeNull();
    expect(JSON.parse(localStorage.getItem("conduit:vault-sections-collapsed")!)).toEqual(["lin-clients"]);
  });

  it("brings a vault to front when you work in its tree", async () => {
    await setup();
    await act(async () => {
      fireEvent.pointerDown(within(sectionOf("Clients")).getByText("nas-backup"));
    });
    expect(sent("open_vaults_activate")).toEqual([{ vaultId: "lin-clients" }]);
  });

  it("brings a vault to front when the keyboard moves into its tree", async () => {
    await setup();
    const row = within(sectionOf("Clients")).getAllByRole("treeitem")[0];
    await act(async () => {
      // Tab goes down on the control before the tree and up on the row it moved to.
      row.focus();
      fireEvent.keyUp(row, { key: "Tab" });
    });
    expect(sent("open_vaults_activate")).toEqual([{ vaultId: "lin-clients" }]);
  });

  it("brings a vault to front when a key works in its tree, not when a shortcut only passes through or Tab leaves", async () => {
    await setup();
    const row = within(sectionOf("Clients")).getAllByRole("treeitem")[0];
    row.focus();
    await act(async () => {
      fireEvent.keyDown(row, { key: "e", metaKey: true });
      fireEvent.keyDown(row, { key: "Tab" });
    });
    expect(sent("open_vaults_activate")).toEqual([]);
    await act(async () => void fireEvent.keyDown(row, { key: "ArrowDown" }));
    expect(sent("open_vaults_activate")).toEqual([{ vaultId: "lin-clients" }]);
  });

  it("leaves the vault in front when a dialog gives the focus back to another vault's row", async () => {
    await setup();
    const row = within(sectionOf("Clients")).getAllByRole("treeitem")[0];
    row.focus();
    const dialog = render(
      <Dialog open title="Create vault" onClose={() => {}}>
        <input aria-label="Master password" autoFocus />
      </Dialog>,
    );
    act(() => useVaultStore.setState({ currentVaultPath: "/v/New.conduit" }));
    await act(async () => dialog.unmount());
    expect(row).toHaveFocus();
    expect(sent("open_vaults_activate")).toEqual([]);
    expect(useVaultStore.getState().currentVaultPath).toBe("/v/New.conduit");
  });

  it("brings the vault that was in front back when a new file is called off, and only then", async () => {
    await setup();
    act(() => announceUnlockDismissed());
    expect(sent("open_vaults_activate")).toEqual([]);
    act(() => useVaultStore.setState({ activeVaultId: null, currentVaultPath: "/v/New.conduit" }));
    await act(async () => announceUnlockDismissed());
    expect(sent("open_vaults_activate")).toEqual([{ vaultId: "lin-home" }]);
    expect(useVaultStore.getState().currentVaultPath).toBe("/v/Home lab.conduit");
  });

  it("keeps the focus where Lock was, on Unlock", async () => {
    await setup();
    const invoke = vi.mocked(window.electron.invoke);
    const asBefore = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (channel, args) => {
      if (channel === "open_vaults_list") return { ...REPORT, vaults: REPORT.vaults.filter((v) => v.id !== "lin-clients") };
      if (channel === "settings_get") return { recent_vaults: ["/v/Clients.conduit"] };
      return asBefore(channel, args);
    });
    const lock = within(sectionOf("Clients")).getByRole("button", { name: "Lock Clients" });
    lock.focus();
    await act(async () => void fireEvent.click(lock));
    await waitFor(() => expect(within(sectionOf("Clients")).getByRole("button", { name: "Unlock" })).toHaveFocus());
  });

  it("fits the panel however long a name is: the list never scrolls sideways", async () => {
    await setup();
    const list = document.querySelector("[data-cv-sidebar-tree]") as HTMLElement;
    expect(list.className).not.toContain("overflow-x-auto");
    expect(list.className).toContain("overflow-x-hidden");
    expect(list.firstElementChild?.className ?? "").not.toContain("min-w-fit");
  });
});

describe("one search over every open vault", () => {
  it("names the vault of each hit", async () => {
    await setup();
    search("nas");
    const hits = [...document.querySelectorAll("[data-cv-hit-vault]")].map((tag) => [tag.closest("[data-selected], div")!.textContent!.replace(tag.textContent!, ""), tag.textContent]);
    expect(hits).toEqual([
      ["nas-backup", "Clients"],
      ["nas-01", "Home lab"],
    ]);
  });

  it("with one vault open, says each hit's address instead of the one name it would repeat", async () => {
    await setup();
    act(() => {
      useShellStore.setState({ vaultWidth: 288 });
      setAddressOnRight(true);
      useVaultStore.setState({ openVaults: useVaultStore.getState().openVaults.filter((v) => v.id === "lin-home"), activeVaultId: "lin-home" });
    });
    search("10.0.0");
    expect(screen.getByText("Results from 1 open vault")).toBeTruthy();
    expect(document.querySelector("[data-cv-hit-vault]")).toBeNull();
    const hit = screen.getByRole("treeitem", { name: "nas-01" });
    expect(hit.querySelector("[data-meta]")?.textContent).toBe("10.0.0.5");
    resetPanelSettings();
  });

  it("says how many open vaults it searched and which locked vaults it skipped", async () => {
    await setup();
    search("backup");
    expect(screen.getByText("Results from 3 open vaults")).toBeTruthy();
    expect(document.querySelector("[data-cv-vault-skipped]")!.textContent).toBe(
      "2 locked vaults were not searched: Old servers and Birchwood Clinic.",
    );
  });

  it("says when no open vault has a match", async () => {
    await setup();
    search("zzz");
    expect(screen.getByText("No matches in open vaults")).toBeTruthy();
  });
});

describe("a startup team vault that did not connect, with other vaults open", () => {
  const errors = () => [...document.querySelectorAll<HTMLElement>("[data-cv-auto-connect-error]")];
  const fail = () => act(() => useVaultStore.setState({ autoConnectError: "Could not reach the server" }));

  afterEach(() => {
    act(() => useVaultStore.setState({ autoConnectError: null }));
  });

  it("says so once, with Retry, above the vaults and above search results", async () => {
    await setup();
    fail();
    expect(errors()).toHaveLength(1);
    expect(errors()[0].textContent).toContain("Could not reach the server");
    expect(within(errors()[0]).getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(errors()[0].compareDocumentPosition(sections()[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    search("nas");
    expect(errors()).toHaveLength(1);
  });

  it("says it only once when every vault is locked", async () => {
    await setup();
    act(() => useVaultStore.setState({ openVaults: [], activeVaultId: null }));
    expect(document.querySelector("[data-cv-no-vault]")).not.toBeNull();
    fail();
    expect(errors()).toHaveLength(1);
  });
});
