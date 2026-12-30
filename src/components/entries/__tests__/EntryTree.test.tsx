import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import EntryTree from "../EntryTree";
import { useEntryStore } from "../../../stores/entryStore";
import { useSyncStore } from "../../../stores/syncStore";
import { useTeamStore } from "../../../stores/teamStore";
import { useTierStore } from "../../../stores/tierStore";
import { useAuthStore } from "../../../stores/authStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useOpenSessionsStore } from "../../../stores/openSessionsStore";
import { useSessionStore } from "../../../stores/sessionStore";
import { useShellStore } from "../../../stores/shellStore";
import { resetPanelSettings, setAddressOnRight } from "../../vault-panel/panelSettings";
import type { EntryMeta, FolderData } from "../../../types/entry";
import { dragData } from "../treeDrag";
import { toast } from "../../common/Toast";
import { seePlansToastAction } from "../../../lib/plans";

// Stores read settings through window.electron while these modules load.
vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const showContextMenu = vi.fn();
vi.mock("../../../utils/contextMenu", () => ({
  showContextMenu: (...args: unknown[]) => showContextMenu(...args),
}));

const openers = vi.hoisted(() => ({ openFolderView: vi.fn(), openDashboardForEntry: vi.fn() }));
vi.mock("../../../lib/openDashboard", () => openers);

const FOLDERS = [
  { id: "f1", name: "Production", parent_id: null, sort_order: 0 },
  { id: "f2", name: "Databases", parent_id: "f1", sort_order: 0 },
] as unknown as FolderData[];

const ENTRIES = [
  { id: "e1", name: "web-01", entry_type: "ssh", folder_id: "f1", sort_order: 1, is_favorite: true, host: "127.0.0.1" },
  { id: "e2", name: "db-01", entry_type: "ssh", folder_id: "f2", sort_order: 0, is_favorite: false },
  { id: "e3", name: "Runbook", entry_type: "document", folder_id: null, sort_order: 0, is_favorite: false },
  { id: "e4", name: "Locked Box", entry_type: "rdp", folder_id: null, sort_order: 1, is_favorite: false },
] as unknown as EntryMeta[];

function setup({
  expanded = ["f1", "f2"],
  selected = [] as string[],
  locked = [] as string[],
  vaultType = "personal",
  role = null as string | null,
  canManagePermissions = false,
  addresses = false,
} = {}) {
  vi.stubGlobal("electron", {
    invoke: vi.fn(async (cmd: string, args?: { key?: string }) =>
      cmd === "ui_state_get" && args?.key?.startsWith("expanded-folders::") ? expanded : null,
    ),
    on: vi.fn(() => () => undefined),
  });
  useVaultStore.setState({ vaultType, currentVaultPath: "/v/Acme.conduit", teamVaultId: vaultType === "team" ? "t1" : null } as never);
  useEntryStore.setState({
    entries: ENTRIES,
    folders: FOLDERS,
    selectedEntryIds: new Set(selected),
    updateEntry: vi.fn(async () => undefined),
    updateFolder: vi.fn(async () => undefined),
  } as never);
  useTierStore.setState({
    lockedEntryIds: new Set(locked),
    isEntryLocked: (id: string) => locked.includes(id),
    maxConnections: -1,
  } as never);
  useTeamStore.setState({ getEffectiveRole: () => role, canManagePermissions: () => canManagePermissions } as never);
  useSyncStore.setState({ conflictKeys: new Set<string>() } as never);
  useShellStore.setState({ vaultWidth: 288 });
  resetPanelSettings();
  if (addresses) setAddressOnRight(true);
}

const rowOf = (name: string) => screen.getByText(name).closest("[style]") as HTMLElement;

beforeEach(() => {
  showContextMenu.mockReset();
  openers.openFolderView.mockReset();
  openers.openDashboardForEntry.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EntryTree rows", () => {
  it("draws 30px rows indented 12px per level from a 4px inset", async () => {
    setup();
    render(<EntryTree />);
    await screen.findByText("db-01");
    for (const [name, depth] of [["Production", 0], ["Databases", 1], ["db-01", 2], ["web-01", 1], ["Runbook", 0]] as const) {
      const row = rowOf(name);
      expect(row.className).toMatch(/\bh-row\b/);
      expect(row.className).toContain("gap-2");
      expect(row.className).toContain("text-body");
      expect(row.style.paddingLeft).toBe(depth === 0 ? "calc(4px)" : `calc(${4 + depth * 12}px)`);
    }
  });

  it("gives folders a 16px twistie with the harness hook, out of the tab order, and leaves the same slot on leaf rows", async () => {
    setup({ expanded: ["f1"] });
    render(<EntryTree />);
    await screen.findByText("Databases");
    const production = rowOf("Production");
    const twistie = production.querySelector("[data-cv-tree-twistie]") as HTMLElement;
    expect(twistie.className).toContain("size-4");
    expect(twistie.getAttribute("aria-hidden")).toBe("true");
    expect(twistie.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(production.querySelector("button")).toBeNull();
    expect(production.getAttribute("aria-expanded")).toBe("true");
    expect(rowOf("Databases").getAttribute("aria-expanded")).toBe("false");
    const leaf = rowOf("Runbook");
    expect(leaf.querySelector("button")).toBeNull();
    expect(leaf.hasAttribute("aria-expanded")).toBe(false);
    expect(leaf.querySelector("[data-cv-tree-twistie]")?.querySelector("svg")).toBeNull();
  });

  it("shows at rest what belongs to what, with a line under the chevron of every folder above", async () => {
    setup();
    render(<EntryTree />);
    await screen.findByText("db-01");
    const guides = [...rowOf("db-01").querySelectorAll<HTMLElement>("[data-indent-guide]")];
    expect(guides.map((g) => g.style.left)).toEqual(["12px", "24px"]);
    for (const guide of guides) expect(guide.className).not.toMatch(/opacity|hover|transition|animate/);
    expect(rowOf("Runbook").querySelector("[data-indent-guide]")).toBeNull();
  });

  it("marks the selected row with data-selected and the neutral selection", async () => {
    setup({ selected: ["e3"] });
    render(<EntryTree />);
    await screen.findByText("db-01");
    const selected = rowOf("Runbook");
    expect(selected.hasAttribute("data-selected")).toBe(true);
    expect(selected.className).toContain("bg-selected");
    expect(selected.className).toContain("text-ink");
    expect(selected.className).not.toContain("conduit");
    const other = rowOf("db-01");
    expect(other.hasAttribute("data-selected")).toBe(false);
    expect(other.className).toContain("hover:bg-hover");
    expect(other.className).toContain("text-ink-secondary");
  });

  it("draws a small filled star on a favorite, and a lock on a faded row over the plan's limit", async () => {
    setup({ locked: ["e4"] });
    render(<EntryTree />);
    await screen.findByText("db-01");
    const star = rowOf("web-01").querySelector("svg.text-favorite") as SVGElement;
    expect(star.getAttribute("width")).toBe("12");
    const lockedRow = rowOf("Locked Box");
    expect(lockedRow.querySelector("[data-leading]")!.className).toContain("opacity-60");
    const lock = lockedRow.querySelector("svg.text-ink-muted") as SVGElement;
    expect(lock.getAttribute("width")).toBe("16");
  });

  it("renames in a field in the name's place, without the address, and commits on Enter", async () => {
    setup({ addresses: true });
    showContextMenu.mockResolvedValue("rename");
    render(<EntryTree />);
    await screen.findByText("127.0.0.1");
    await act(async () => {
      fireEvent.contextMenu(rowOf("web-01"));
    });
    const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "Rename web-01" });
    expect(input).toHaveFocus();
    expect(input.value).toBe("web-01");
    expect(screen.queryByText("127.0.0.1")).toBeNull();
    expect(input.closest("[role=treeitem]")).toHaveAttribute("draggable", "false");
    fireEvent.change(input, { target: { value: "web-02" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(useEntryStore.getState().updateEntry).toHaveBeenCalledTimes(1);
    expect(useEntryStore.getState().updateEntry).toHaveBeenCalledWith("e1", { name: "web-02" }, undefined);
    expect(await screen.findByText("127.0.0.1")).toBeTruthy();
  });

  it("keeps the name when the field is left empty or left with Escape", async () => {
    setup();
    render(<EntryTree />);
    await screen.findByText("db-01");
    for (const [text, key] of [["  ", "Enter"], ["Other", "Escape"]]) {
      fireEvent.keyDown(rowOf("Runbook"), { key: "F2" });
      const input = await screen.findByRole("textbox", { name: "Rename Runbook" });
      fireEvent.change(input, { target: { value: text } });
      fireEvent.keyDown(input, { key });
      await screen.findByText("Runbook");
    }
    expect(useEntryStore.getState().updateEntry).not.toHaveBeenCalled();
  });
});

describe("EntryTree quiet facts", () => {
  const meta = (name: string) => rowOf(name).querySelector("[data-meta]")?.textContent ?? null;
  const open = (entryId: string) => useOpenSessionsStore.setState({ sessions: [{ sessionId: "s1", name: "db-01", connectionType: "ssh", vault: { vaultId: "v1", name: "Acme" }, entryId, openedBy: { kind: "manual" }, takenOver: false }] } as never);

  it("shows an entry's address and how many entries a folder holds, sub-folders included", async () => {
    setup({ addresses: true });
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect(["web-01", "db-01", "Runbook", "Production", "Databases"].map(meta)).toEqual(["127.0.0.1", null, null, "2", "1"]);
  });

  it("shows the address of an entry that holds others", async () => {
    setup({ addresses: true, expanded: ["f1", "e1"] });
    useEntryStore.setState({ entries: ENTRIES.map((e) => (e.id === "e2" ? { ...e, parent_entry_id: "e1" } : e)) } as never);
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect(rowOf("web-01")).toHaveAttribute("aria-expanded", "true");
    expect(meta("web-01")).toBe("127.0.0.1");
  });

  it("neither shows nor says an address while a person has them turned off, and brings them back at once", async () => {
    setup();
    act(() => setAddressOnRight(false));
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect(meta("web-01")).toBeNull();
    expect(rowOf("web-01")).not.toHaveAttribute("aria-description");
    expect(meta("Production")).toBe("2");
    act(() => setAddressOnRight(true));
    expect(meta("web-01")).toBe("127.0.0.1");
  });

  it("drops the addresses in a pane under 260px and keeps the counts", async () => {
    setup({ addresses: true });
    act(() => useShellStore.setState({ vaultWidth: 259 }));
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect(meta("web-01")).toBeNull();
    expect(rowOf("web-01")).toHaveAccessibleDescription("127.0.0.1");
    expect(meta("Production")).toBe("2");
    act(() => useShellStore.setState({ vaultWidth: 260 }));
    expect(meta("web-01")).toBe("127.0.0.1");
  });

  it("decides by depth, not by each name, whether a host that can be cut has room", async () => {
    setup({ addresses: true });
    const host = { entry_type: "web", host: "https://grafana.acme.example" };
    useEntryStore.setState({ entries: ENTRIES.map((e) => (e.id === "e1" || e.id === "e2" ? { ...e, ...host } : e)) } as never);
    act(() => useShellStore.setState({ vaultWidth: 287 }));
    render(<EntryTree />);
    await screen.findByText("db-01");
    // One level deep, and two.
    expect([meta("web-01"), meta("db-01")]).toEqual(["grafana.acme.example", null]);
    act(() => useShellStore.setState({ vaultWidth: 288 }));
    expect([meta("web-01"), meta("db-01")]).toEqual(["grafana.acme.example", "grafana.acme.example"]);
  });

  it("draws the chips of the tree flat, as hundreds of them scroll by", async () => {
    setup({ addresses: true });
    render(<EntryTree />);
    await screen.findByText("db-01");
    const plate = rowOf("db-01").querySelector("[data-leading] [class*='border-plate-line']")!;
    expect(plate.className).not.toContain("shadow");
  });

  it("puts a dot on the chip of an entry with an open session", async () => {
    setup({ addresses: true });
    useVaultStore.setState({ activeVaultId: "v1" } as never);
    open("e1");
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect(rowOf("web-01").querySelector("[data-live]")).not.toBeNull();
    expect(rowOf("db-01").querySelector("[data-live]")).toBeNull();
    act(() => useOpenSessionsStore.setState({ sessions: [] }));
    expect(rowOf("web-01").querySelector("[data-live]")).toBeNull();
  });

  it("puts no dot on the entry of a page that failed to load, though the main process still holds its session", async () => {
    setup({ addresses: true });
    useVaultStore.setState({ activeVaultId: "v1" } as never);
    open("e1");
    act(() => useSessionStore.setState({ sessions: [{ id: "s1", type: "web", title: "web-01", status: "disconnected" }] }));
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect(rowOf("web-01").querySelector("[data-live]")).toBeNull();
    expect(rowOf("web-01")).toHaveAccessibleDescription("127.0.0.1");
    act(() => {
      useSessionStore.setState({ sessions: [] });
      useOpenSessionsStore.setState({ sessions: [] });
    });
  });

  it("names a row by the entry's name alone and says the rest in its description", async () => {
    setup({ addresses: true });
    useVaultStore.setState({ activeVaultId: "v1" } as never);
    open("e1");
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect(rowOf("web-01")).toHaveAccessibleName("web-01");
    expect(rowOf("web-01")).toHaveAccessibleDescription("Connected, 127.0.0.1");
    expect(rowOf("Production")).toHaveAccessibleName("Production");
    expect(rowOf("Production")).toHaveAccessibleDescription("2 entries");
    expect(rowOf("Databases")).toHaveAccessibleDescription("1 entry");
    act(() => useOpenSessionsStore.setState({ sessions: [] }));
  });
});

describe("EntryTree on its sheet", () => {
  it("has the same 6px above its rows and below them", async () => {
    setup();
    render(<EntryTree />);
    await screen.findByText("db-01");
    // With the sheet's own 4px: 2 above; below, 8px of drop strip of which 2 lie under the last row and 4 on the sheet's space.
    expect(screen.getByRole("tree")).toHaveClass("pt-0.5");
    expect(document.querySelector("[data-cv-tree-root-drop]")).toHaveClass("h-2", "-mt-0.5", "-mb-1", "rounded-md");
  });
});

describe("EntryTree flat mode", () => {
  it("labels each group in title case without uppercase or letter spacing", async () => {
    setup();
    render(<EntryTree searchQuery="01" />);
    const label = await screen.findByTitle("Production / Databases");
    expect(label.textContent).toBe("Production / Databases");
    expect([...label.children].map((part) => part.textContent)).toEqual(["Production", " / Databases"]);
    expect(label.firstElementChild).toHaveClass("min-w-0", "truncate");
    expect(label.lastElementChild).toHaveClass("shrink-0");
    expect(label.className).toMatch(/\bh-row\b/);
    expect(label.className).not.toMatch(/\bpt-2\b/);
    expect(label.parentElement?.className).toContain("mt-2");
    expect(label.className).not.toMatch(/\buppercase\b/);
    expect(label.className).not.toMatch(/\btracking-/);
    expect(label.className).toContain("text-meta");
    expect(label.className).toContain("font-semibold");
    expect(label.className).toContain("text-ink-muted");
    expect(screen.getByTitle("Production").textContent).toBe("Production");
  });

  it("keeps the empty texts", async () => {
    setup();
    render(<EntryTree searchQuery="zzz" />);
    await waitFor(() => expect(screen.getByText("No matching entries")).toBeTruthy());
    expect(screen.getByText("No matching entries").className).toContain("text-body");
  });
});

type MenuItem = { id: string; label: string; icon?: string; type?: string };

async function menuFor(name: string, choose: string | null = null): Promise<MenuItem[]> {
  showContextMenu.mockResolvedValue(choose);
  await act(async () => {
    fireEvent.contextMenu(rowOf(name));
  });
  await waitFor(() => expect(showContextMenu).toHaveBeenCalled());
  const calls = showContextMenu.mock.calls;
  return calls[calls.length - 1][2] as MenuItem[];
}

describe("EntryTree View info", () => {
  it("puts View info first in a folder menu, then a separator, and opens the folder view", async () => {
    setup();
    render(<EntryTree />);
    await screen.findByText("db-01");
    const items = await menuFor("Production", "view_info");
    expect(items[0]).toEqual({ id: "view_info", label: "View info" });
    expect(items[1].type).toBe("separator");
    expect(items[2].id).toBe("new_entry");
    await waitFor(() => expect(openers.openFolderView).toHaveBeenCalledWith("f1"));
    expect(openers.openDashboardForEntry).not.toHaveBeenCalled();
  });

  it("gives a team viewer View info alone, and no doubled separator before Manage permissions", async () => {
    setup({ vaultType: "team", role: "viewer" });
    const { unmount } = render(<EntryTree />);
    await screen.findByText("db-01");
    expect((await menuFor("Production")).map((i) => i.id)).toEqual(["view_info"]);
    unmount();

    showContextMenu.mockReset();
    setup({ vaultType: "team", role: "viewer", canManagePermissions: true });
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect((await menuFor("Production")).map((i) => i.id)).toEqual(["view_info", "sep_perms", "manage_permissions"]);
  });

  it("opens an entry's info tab from its plain View info item", async () => {
    setup();
    render(<EntryTree />);
    await screen.findByText("db-01");
    const items = await menuFor("web-01", "view_info");
    expect(items.find((i) => i.id === "view_info")).toEqual({ id: "view_info", label: "View info" });
    await waitFor(() => expect(openers.openDashboardForEntry).toHaveBeenCalledWith("e1"));
    expect(openers.openFolderView).not.toHaveBeenCalled();
  });
});

describe("EntryTree RD Gateway objects", () => {
  const GATEWAY = {
    id: "g1", name: "Office gateway", entry_type: "credential", credential_type: "rd_gateway",
    folder_id: null, sort_order: 2, is_favorite: false, config: { gatewayHostname: "gw" },
  } as unknown as EntryMeta;

  function withGateway(rdpConfigs: Record<string, unknown>[]) {
    const rdp = rdpConfigs.map((config, i) => ({
      id: `r${i}`, name: `app-0${i}`, entry_type: "rdp", folder_id: null, sort_order: 3 + i, is_favorite: false, config,
    })) as unknown as EntryMeta[];
    useEntryStore.setState({ entries: [...ENTRIES, GATEWAY, ...rdp], selectedEntryIds: new Set(["g1"]), selectedEntryId: "g1" } as never);
  }

  it("shows a gateway in the tree with the gateway color, not the credential color", async () => {
    setup();
    withGateway([]);
    render(<EntryTree />);
    const row = rowOf(await screen.findByText("Office gateway").then((el) => el.textContent!));
    expect(row.querySelector(".text-entry-rdp")).not.toBeNull();
    expect(row.querySelector(".text-entry-credential")).toBeNull();
  });

  it("says how many RDP entries use a gateway before deleting it", async () => {
    setup();
    withGateway([{ gatewayId: "g1" }, { gatewayId: "g1" }, {}]);
    render(<EntryTree />);
    await screen.findByText("Office gateway");
    act(() => {
      document.dispatchEvent(new CustomEvent("conduit:delete-selected"));
    });
    expect(await screen.findByText("Delete Office gateway?")).toBeTruthy();
    expect(screen.getByText("2 RDP entries use it and will not connect until you pick another gateway for them.")).toBeTruthy();
  });
});

type MenuTree = MenuItem & { children?: MenuItem[] };

function recordCreateEvents() {
  const events: Array<{ type: string; detail: unknown }> = [];
  const record = (e: Event) => events.push({ type: e.type, detail: (e as CustomEvent).detail });
  document.addEventListener("conduit:new-entry", record);
  document.addEventListener("conduit:new-folder", record);
  return {
    events,
    stop: () => {
      document.removeEventListener("conduit:new-entry", record);
      document.removeEventListener("conduit:new-folder", record);
    },
  };
}

describe("EntryTree create items", () => {
  it("gives a folder a typed New entry submenu, then New folder and Add knowledge article", async () => {
    setup();
    render(<EntryTree />);
    await screen.findByText("db-01");
    const items = (await menuFor("Production")) as MenuTree[];
    expect(items.slice(2, 5).map((i) => i.id)).toEqual(["new_entry", "new_folder", "new_article"]);
    const children = items[2].children!.filter((c) => !c.type).map((c) => c.label);
    expect(children).toEqual(["SSH", "RDP", "VNC", "Web", "RD Gateway", "Document", "Command", "Password", "SSH key"]);
  });

  it("creates a typed entry or a subfolder inside the right-clicked folder", async () => {
    setup();
    const { events, stop } = recordCreateEvents();
    render(<EntryTree />);
    await screen.findByText("db-01");
    await menuFor("Databases", "new_entry:rdp");
    await menuFor("Databases", "new_entry:credential:ssh_key");
    await menuFor("Databases", "new_folder");
    await waitFor(() => expect(events).toHaveLength(3));
    stop();
    expect(events).toEqual([
      { type: "conduit:new-entry", detail: { folderId: "f2", type: "rdp" } },
      { type: "conduit:new-entry", detail: { folderId: "f2", type: "credential", credentialType: "ssh_key" } },
      { type: "conduit:new-folder", detail: { parentId: "f2" } },
    ]);
  });

  it("offers New in this folder on an entry and creates beside it", async () => {
    setup();
    const { events, stop } = recordCreateEvents();
    render(<EntryTree />);
    await screen.findByText("db-01");
    const items = (await menuFor("web-01", "new_entry:ssh")) as MenuTree[];
    const here = items.find((i) => i.id === "new_here")!;
    expect(here.label).toBe("New in this folder");
    expect(here.children!.map((c) => c.id)).toContain("new_folder");
    await menuFor("web-01", "new_folder");
    await waitFor(() => expect(events).toHaveLength(2));
    stop();
    expect(events).toEqual([
      { type: "conduit:new-entry", detail: { folderId: "f1", type: "ssh" } },
      { type: "conduit:new-folder", detail: { parentId: "f1" } },
    ]);
  });

  it("names the entry submenu for the top level when the entry has no folder", async () => {
    setup();
    const { events, stop } = recordCreateEvents();
    render(<EntryTree />);
    await screen.findByText("db-01");
    const items = (await menuFor("Runbook", "new_entry:web")) as MenuTree[];
    expect(items.find((i) => i.id === "new_here")?.label).toBe("New at top level");
    await waitFor(() => expect(events).toHaveLength(1));
    stop();
    expect(events[0]).toEqual({ type: "conduit:new-entry", detail: { folderId: null, type: "web" } });
  });

  it("leaves create items off an entry for a team viewer and off a locked entry", async () => {
    setup({ vaultType: "team", role: "viewer" });
    const { unmount } = render(<EntryTree />);
    await screen.findByText("db-01");
    expect((await menuFor("web-01")).map((i) => i.id)).not.toContain("new_here");
    unmount();

    showContextMenu.mockReset();
    setup({ locked: ["e4"] });
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect((await menuFor("Locked Box")).map((i) => i.id)).not.toContain("new_here");
  });

  it("offers See plans, not a louder upgrade, on a locked entry, and opens the plans page", async () => {
    setup({ locked: ["e4"] });
    const invoke = (globalThis as unknown as { electron: { invoke: ReturnType<typeof vi.fn> } }).electron.invoke;
    render(<EntryTree />);
    await screen.findByText("db-01");
    const items = await menuFor("Locked Box", "see_plans");
    expect(items.find((i) => i.id === "see_plans")?.label).toBe("See plans");
    expect(items.map((i) => i.label.toLowerCase())).not.toContain("upgrade to access");
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("auth_open_pricing", undefined));
    showContextMenu.mockReset();
    expect((await menuFor("web-01")).map((i) => i.id)).not.toContain("see_plans");
  });

  it("closes a full connection list with one quiet line and a See plans link, never in local mode", async () => {
    setup();
    useTierStore.setState({ maxConnections: 3 } as never);
    useAuthStore.setState({ authMode: "authenticated" } as never);
    const { unmount } = render(<EntryTree />);
    await screen.findByText("db-01");
    const line = document.querySelector("[data-cv-connection-limit]")!;
    expect(line.textContent).toBe("Connection limit reached (3/3). See plans");
    expect(line.querySelectorAll("[data-cv-see-plans]")).toHaveLength(1);
    unmount();
    useAuthStore.setState({ authMode: "local" } as never);
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect(document.querySelector("[data-cv-connection-limit]")).toBeNull();
  });

  it("shows no connection-limit line while the plan has room", async () => {
    setup();
    useTierStore.setState({ maxConnections: 10 } as never);
    useAuthStore.setState({ authMode: "authenticated" } as never);
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect(document.querySelector("[data-cv-connection-limit]")).toBeNull();
  });

  it("says an empty vault has no entries on one short line, and where to create in its tip", async () => {
    setup();
    useEntryStore.setState({ entries: [], folders: [] } as never);
    const { unmount } = render(<EntryTree />);
    expect((await screen.findByText("No entries yet")).title).toBe("Right-click or use + to add an entry");
    unmount();

    setup({ vaultType: "team", role: "editor" });
    useEntryStore.setState({ entries: [], folders: [] } as never);
    render(<EntryTree />);
    expect((await screen.findByText("No entries yet")).title).toBe("Right-click or use + to add an entry");
  });
});

describe("EntryTree keyboard", () => {
  const rowsInTabOrder = () => screen.getAllByRole("treeitem").filter((r) => r.tabIndex === 0);

  it("is one labelled tree with a single tab stop on the first row", async () => {
    setup();
    render(<EntryTree />);
    await screen.findByText("db-01");
    const tree = screen.getByRole("tree");
    expect(tree.getAttribute("aria-label")).toBeTruthy();
    expect(screen.getAllByRole("treeitem").map((r) => r.getAttribute("aria-level"))).toEqual(["1", "2", "3", "2", "1", "1"]);
    expect(rowsInTabOrder()).toEqual([rowOf("Production")]);
    expect(tree.querySelectorAll("button, a, input").length).toBe(0);
  });

  it("moves focus and the selection with the arrow keys, and the tab stop follows", async () => {
    setup();
    render(<EntryTree />);
    await screen.findByText("db-01");
    const production = rowOf("Production");
    production.focus();
    fireEvent.keyDown(production, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rowOf("Databases"));
    expect(useEntryStore.getState().selectedEntryId).toBe("f2");
    expect(rowsInTabOrder()).toEqual([rowOf("Databases")]);
    fireEvent.keyDown(rowOf("Databases"), { key: "End" });
    expect(document.activeElement).toBe(rowOf("Locked Box"));
    fireEvent.keyDown(rowOf("Locked Box"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(rowOf("Runbook"));
  });

  it("closes a folder with Left, opens it with Right and steps to the parent", async () => {
    setup();
    render(<EntryTree />);
    await screen.findByText("db-01");
    fireEvent.keyDown(rowOf("Databases"), { key: "ArrowLeft" });
    await waitFor(() => expect(screen.queryByText("db-01")).toBeNull());
    expect(rowOf("Databases").getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(rowOf("Databases"), { key: "ArrowRight" });
    await screen.findByText("db-01");
    fireEvent.keyDown(rowOf("db-01"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(rowOf("Databases"));
  });

  it("opens the selected entry with Enter", async () => {
    setup();
    const openEntry = vi.fn();
    useEntryStore.setState({ openEntry } as never);
    render(<EntryTree />);
    await screen.findByText("db-01");
    fireEvent.keyDown(rowOf("db-01"), { key: "Enter" });
    expect(openEntry).toHaveBeenCalledWith("e2", undefined);
  });

  it("renames with F2 and gives focus back to the row when the rename ends", async () => {
    setup();
    render(<EntryTree />);
    await screen.findByText("db-01");
    rowOf("Runbook").focus();
    fireEvent.keyDown(rowOf("Runbook"), { key: "F2" });
    const input = (await screen.findByDisplayValue("Runbook")) as HTMLInputElement;
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(screen.queryByDisplayValue("Runbook")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(rowOf("Runbook")));
  });

  it("does not rename a team entry the person may only view", async () => {
    setup({ vaultType: "team", role: "viewer" });
    render(<EntryTree />);
    await screen.findByText("db-01");
    fireEvent.keyDown(rowOf("Runbook"), { key: "F2" });
    expect(screen.queryByDisplayValue("Runbook")).toBeNull();
  });

  it("opens the same menu as a right click from Space, the menu key and Shift+F10", async () => {
    setup();
    showContextMenu.mockResolvedValue(null);
    render(<EntryTree />);
    await screen.findByText("db-01");
    const row = rowOf("web-01");
    fireEvent.keyDown(row, { key: " " });
    await waitFor(() => expect(showContextMenu).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(row, { key: "ContextMenu" });
    fireEvent.keyDown(row, { key: "F10", shiftKey: true });
    await waitFor(() => expect(showContextMenu).toHaveBeenCalledTimes(3));
    const items = showContextMenu.mock.calls[0][2] as MenuItem[];
    expect(items.map((i) => i.id)).toContain("view_info");
  });

  it("walks search results as one flat list", async () => {
    setup();
    render(<EntryTree searchQuery="01" />);
    await screen.findByText("db-01");
    const items = screen.getAllByRole("treeitem");
    expect(items.map((r) => r.textContent)).toEqual(["web-01", "db-01"]);
    items[0].focus();
    fireEvent.keyDown(items[0], { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);
  });
});

describe("EntryTree long names", () => {
  const LONG = "Customers and Managed Service Clients and Their Many Long Winded Sub Accounts";

  it("keeps a long name on one line inside the row and shows it in full on hover", async () => {
    setup();
    useEntryStore.setState({ folders: [{ id: "f9", name: LONG, parent_id: null, sort_order: 0 }] as unknown as FolderData[], entries: [] } as never);
    render(<EntryTree />);
    const name = await screen.findByText(LONG);
    expect(name.className).toContain("truncate");
    expect(name.className).toContain("min-w-0");
    expect(name.title).toBe(LONG);
    const row = rowOf(LONG);
    expect(row.className).toContain("min-w-0");
    expect(row.className).toContain("whitespace-nowrap");
  });

  it("keeps the vault tag and the star beside a truncated name", async () => {
    setup();
    useEntryStore.setState({ entries: [{ ...ENTRIES[0], name: LONG }] as unknown as EntryMeta[] } as never);
    render(<EntryTree />);
    const name = await screen.findByText(LONG);
    expect(name.nextElementSibling?.getAttribute("class")).toMatch(/\bshrink-0\b/);
  });
});

describe("EntryTree delete confirmation", () => {
  const SYNC_ON = { softLocked: false, killSwitch: false, deviceLimit: null, vault: { shared: false }, status: { kind: "up-to-date", lastSyncedMs: 1, conflictCount: 0, sessionBadge: null, prompts: [] } };

  async function askToDelete(name: string) {
    showContextMenu.mockResolvedValue("delete");
    render(<EntryTree />);
    await screen.findByText("db-01");
    await act(async () => {
      fireEvent.contextMenu(rowOf(name));
    });
    return screen.findByRole("dialog");
  }

  it("says a deleted folder can be brought back from Recently deleted when the vault syncs", async () => {
    setup();
    useSyncStore.setState({ state: SYNC_ON } as never);
    const dialog = await askToDelete("Production");
    expect(within(dialog).getByRole("heading").textContent).toBe("Delete Production?");
    expect(dialog.textContent).toMatch(/The \d+ items? in it go too; you can bring them back from Recently deleted in Settings, Sync\./);
    useSyncStore.setState({ state: null } as never);
  });

  it("names the entry in the title and says where it goes in one sentence", async () => {
    setup();
    useSyncStore.setState({ state: SYNC_ON } as never);
    const synced = await askToDelete("db-01");
    expect(within(synced).getByRole("heading").textContent).toBe("Delete db-01?");
    expect(synced.textContent).toContain("You can bring it back from Recently deleted in Settings, Sync.");
    expect(synced.textContent).not.toContain("Are you sure");
    useSyncStore.setState({ state: null } as never);
  });

  it("gives the focus to the next row once the one that had it is gone", async () => {
    setup();
    useEntryStore.setState({ deleteEntry: vi.fn(async (id: string) => useEntryStore.setState({ entries: ENTRIES.filter((e) => e.id !== id) })) } as never);
    render(<EntryTree />);
    await screen.findByText("db-01");
    rowOf("db-01").focus();
    await menuFor("db-01", "delete");
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(rowOf("web-01")).toHaveFocus());
    expect(screen.queryByText("db-01")).toBeNull();
  });

  it("says nothing about getting an item back when nothing keeps it", async () => {
    setup();
    useSyncStore.setState({ state: null } as never);
    const dialog = await askToDelete("Production");
    expect(dialog.textContent).not.toContain("Recently deleted");
    expect(dialog.textContent).toContain("none of it can be brought back");
  });
});

describe("EntryTree move to", () => {
  it("offers Move to... on an entry and a folder an editor can change, and not on a viewer's menu", async () => {
    setup();
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect((await menuFor("web-01")).map((i) => i.id)).toContain("move_to");
    expect((await menuFor("Production")).map((i) => i.id)).toContain("move_to");
  });

  it("leaves it off for a team viewer", async () => {
    setup({ vaultType: "team", role: "viewer" });
    render(<EntryTree />);
    await screen.findByText("db-01");
    expect((await menuFor("Production")).map((i) => i.id)).not.toContain("move_to");
  });

  it("moves an entry to the folder picked from the dialog, like a drag onto that folder", async () => {
    setup();
    const moveEntries = vi.fn(async () => ({ moved: 1, failed: 0 }));
    useEntryStore.setState({ moveEntries } as never);
    render(<EntryTree />);
    await screen.findByText("db-01");
    await menuFor("Runbook", "move_to");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Databases/ }));
    await waitFor(() => expect(moveEntries).toHaveBeenCalledWith(["e3"], { folder_id: "f2" }, undefined));
  });

  it("gives the focus to the row in its new place, though the row it had was taken away", async () => {
    setup();
    const moveEntries = vi.fn(async () => {
      useEntryStore.setState({ entries: ENTRIES.map((e) => (e.id === "e3" ? { ...e, folder_id: "f2" } : e)) });
      return { moved: 1, failed: 0 };
    });
    useEntryStore.setState({ moveEntries } as never);
    render(<EntryTree />);
    await screen.findByText("db-01");
    rowOf("Runbook").focus();
    const before = rowOf("Runbook");
    await menuFor("Runbook", "move_to");
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Databases/ }));
    await waitFor(() => expect(rowOf("Runbook")).toHaveFocus());
    expect(rowOf("Runbook")).not.toBe(before);
  });

  it("moves a folder to the top level, and will not offer the folder itself or where it is now", async () => {
    setup();
    const moveFolders = vi.fn(async () => ({ moved: 1, failed: 0 }));
    useEntryStore.setState({ moveFolders } as never);
    render(<EntryTree />);
    await screen.findByText("db-01");
    await menuFor("Databases", "move_to");
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByRole("button", { name: /Databases/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(dialog).getByRole("button", { name: /Production/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: /Top level/ }));
    await waitFor(() => expect(moveFolders).toHaveBeenCalledWith(["f2"], null, undefined));
  });
});

describe("EntryTree expanded rows across reloads", () => {
  const REPLICA = { id: "e5", name: "web-01-replica", entry_type: "ssh", folder_id: null, parent_entry_id: "e1", sort_order: 0, is_favorite: false } as unknown as EntryMeta;
  const NESTED = [...ENTRIES, REPLICA];

  const savedExpanded = () =>
    vi
      .mocked(window.electron.invoke)
      .mock.calls.filter(([cmd, args]) => cmd === "ui_state_set" && (args as { key: string }).key.startsWith("expanded-folders::"))
      .map(([, args]) => (args as { value: string[] }).value);

  const lastSaved = () => savedExpanded()[savedExpanded().length - 1];

  // A start: the tree is up and has read what was open before the vault's lists arrive.
  async function startThenLoad(expanded: string[], entries: EntryMeta[], folders: FolderData[]) {
    setup({ expanded });
    useEntryStore.setState({ entries: [], folders: [] });
    render(<EntryTree />);
    await act(async () => {});
    act(() => useEntryStore.setState({ entries, folders: [...folders] }));
  }

  it("keeps an entry with nested entries open, and saves nothing less than was open", async () => {
    await startThenLoad(["f1", "e1"], NESTED, FOLDERS);
    expect(screen.getByText("web-01-replica")).toBeInTheDocument();
    expect(rowOf("web-01").getAttribute("aria-expanded")).toBe("true");
    act(() => useEntryStore.setState({ folders: [...FOLDERS] }));
    expect(screen.getByText("web-01-replica")).toBeInTheDocument();
    expect(savedExpanded()).toEqual([]);
  });

  it("forgets a deleted entry even when no folder changed", async () => {
    await startThenLoad(["f1", "e1"], NESTED, FOLDERS);
    act(() => useEntryStore.setState({ entries: NESTED.filter((e) => e.id !== "e1" && e.id !== "e5") }));
    expect(lastSaved()).toEqual(["f1"]);
  });

  it("forgets a deleted folder and keeps the open entry", async () => {
    await startThenLoad(["f2", "e1"], NESTED, FOLDERS);
    act(() => useEntryStore.setState({ folders: FOLDERS.filter((f) => f.id !== "f2") }));
    expect(lastSaved()).toEqual(["e1"]);
  });

  it("tidies a vault that has entries and no folders", async () => {
    const flat = NESTED.map((e) => ({ ...e, folder_id: null }));
    await startThenLoad(["gone", "e1"], flat, []);
    expect(screen.getByText("web-01-replica")).toBeInTheDocument();
    expect(lastSaved()).toEqual(["e1"]);
  });
});

describe("EntryTree double-click", () => {
  const GATEWAY = { id: "g1", name: "Edge", entry_type: "credential", credential_type: "rd_gateway", folder_id: null, sort_order: 2, is_favorite: false } as unknown as EntryMeta;

  async function setupGateway(options: Parameters<typeof setup>[0] = {}) {
    setup(options);
    useEntryStore.setState({ entries: [...ENTRIES, GATEWAY] } as never);
    const edited = vi.fn();
    const onEdit = (e: Event) => edited((e as CustomEvent).detail);
    document.addEventListener("conduit:edit-entry", onEdit);
    render(<EntryTree />);
    await screen.findByText("Edge");
    return { edited, stop: () => document.removeEventListener("conduit:edit-entry", onEdit) };
  }

  it("opens the edit dialog of an RD Gateway", async () => {
    const { edited, stop } = await setupGateway();
    fireEvent.doubleClick(rowOf("Edge"));
    await waitFor(() => expect(edited).toHaveBeenCalledWith("g1"));
    expect(openers.openDashboardForEntry).not.toHaveBeenCalled();
    stop();
  });

  it("shows a gateway's info page to someone who may not edit it", async () => {
    const { edited, stop } = await setupGateway({ vaultType: "team", role: "viewer" });
    fireEvent.doubleClick(rowOf("Edge"));
    await waitFor(() => expect(openers.openDashboardForEntry).toHaveBeenCalledWith("g1"));
    expect(edited).not.toHaveBeenCalled();
    stop();
  });

  it("goes to the open session of a connection instead of connecting again", async () => {
    setup();
    const openEntry = vi.fn();
    useEntryStore.setState({ openEntry } as never);
    useVaultStore.setState({ activeVaultId: "v1" } as never);
    useSessionStore.setState({
      sessions: [{ id: "s1", type: "ssh", title: "db-01", status: "connected", entryId: "e2", vaultId: "v1" }],
      activeSessionId: null,
    });
    useOpenSessionsStore.setState({ sessions: [] });
    render(<EntryTree />);
    await screen.findByText("db-01");
    fireEvent.doubleClick(rowOf("db-01"));
    expect(openEntry).not.toHaveBeenCalled();
    useSessionStore.setState({ sessions: [] });
  });

  it.each([
    ["ssh", ["Go to session", "Open new session"]],
    ["web", ["Go to session", "Open new session"]],
    ["rdp", ["Go to session", "Open with"]],
    ["vnc", ["Go to session", "Open with"]],
  ])("leads the menu of an open %s entry with its session", async (type, expected) => {
    setup();
    useEntryStore.setState({ entries: [{ ...ENTRIES[1], entry_type: type }] } as never);
    useVaultStore.setState({ activeVaultId: "v1" } as never);
    useSessionStore.setState({
      sessions: [{ id: "s1", type: type as "ssh", title: "db-01", status: "connected", entryId: "e2", vaultId: "v1" }],
      activeSessionId: null,
    });
    useOpenSessionsStore.setState({ sessions: [] });
    showContextMenu.mockResolvedValue(null);
    render(<EntryTree />);
    await screen.findByText("db-01");
    fireEvent.contextMenu(rowOf("db-01"));
    await waitFor(() => expect(showContextMenu).toHaveBeenCalled());
    const items = showContextMenu.mock.calls[0][2] as { label: string }[];
    expect(items.slice(0, 2).map((i) => i.label)).toEqual(expected);
    useSessionStore.setState({ sessions: [] });
  });
});

describe("EntryTree menu of a connection", () => {
  const openEntry = vi.fn();

  async function setupTree({ open = true } = {}) {
    setup();
    openEntry.mockReset();
    useEntryStore.setState({ openEntry } as never);
    useVaultStore.setState({ activeVaultId: "v1" } as never);
    useOpenSessionsStore.setState({ sessions: [] });
    useSessionStore.setState({ sessions: [], activeSessionId: null });
    const { addSession } = useSessionStore.getState();
    if (open) addSession({ id: "s1", type: "ssh", title: "db-01", status: "connected", entryId: "e2", vaultId: "v1" });
    addSession({ id: "shell", type: "local_shell", title: "Terminal", status: "connected" });
    render(<EntryTree />);
    await screen.findByText("db-01");
  }

  afterEach(() => useSessionStore.getState().clearAll());

  it("offers only Open session for an entry that has no session", async () => {
    await setupTree({ open: false });
    const items = await menuFor("db-01");
    expect(items[0]).toMatchObject({ id: "open", label: "Open session" });
    expect(items.map((i) => i.label)).not.toContain("Go to session");
  });

  it("goes to the session from Go to session, without connecting", async () => {
    await setupTree();
    await menuFor("db-01", "go_to_session");
    await waitFor(() => expect(useSessionStore.getState().activeSessionId).toBe("s1"));
    expect(openEntry).not.toHaveBeenCalled();
  });

  it("connects again from Open new session", async () => {
    await setupTree();
    showContextMenu.mockImplementation(async (_x: number, _y: number, items: MenuItem[]) => items.find((i) => i.label === "Open new session")?.id ?? null);
    await act(async () => {
      fireEvent.contextMenu(rowOf("db-01"));
    });
    await waitFor(() => expect(openEntry).toHaveBeenCalledWith("e2", undefined));
  });
});

describe("EntryTree double-click on a row", () => {
  it("selects just the gateway it opens, dropping a selection of several", async () => {
    setup({ selected: ["e1", "e3"] });
    const gateway = { id: "g1", name: "Edge", entry_type: "credential", credential_type: "rd_gateway", folder_id: null, sort_order: 2 };
    useEntryStore.setState({ entries: [...ENTRIES, gateway] } as never);
    render(<EntryTree />);
    await screen.findByText("Edge");

    fireEvent.doubleClick(rowOf("Edge"));

    await waitFor(() => expect([...useEntryStore.getState().selectedEntryIds]).toEqual(["g1"]));
  });

  it("selects just that entry, dropping a selection of several", async () => {
    setup({ selected: ["e1", "e3"] });
    useEntryStore.setState({ openEntry: vi.fn() } as never);
    render(<EntryTree />);
    await screen.findByText("db-01");

    fireEvent.doubleClick(rowOf("db-01"));

    expect([...useEntryStore.getState().selectedEntryIds]).toEqual(["e2"]);
  });

  it("says a locked entry is locked, with the way to the plans, and opens nothing", async () => {
    setup({ locked: ["e4"] });
    const openEntry = vi.fn();
    useEntryStore.setState({ openEntry } as never);
    const said = vi.spyOn(toast, "error");
    render(<EntryTree />);
    await screen.findByText("db-01");

    fireEvent.doubleClick(rowOf("Locked Box"));

    expect(said).toHaveBeenCalledWith("This entry is locked on your plan", { actions: [seePlansToastAction] });
    expect(openEntry).not.toHaveBeenCalled();
    said.mockRestore();
  });
});

describe("EntryTree in a team vault, where the role differs by folder", () => {
  const GATEWAY = { id: "g1", name: "Edge", entry_type: "credential", credential_type: "rd_gateway", folder_id: "f2", sort_order: 2, is_favorite: false } as unknown as EntryMeta;
  const ARCHIVE = { id: "f9", name: "Archive", parent_id: null, sort_order: 1 } as unknown as FolderData;

  /** May only look inside Production; may edit everywhere else, its sub-folder included. */
  async function setupRoles() {
    setup({ vaultType: "team" });
    const moveEntries = vi.fn(async () => ({ moved: 1, failed: 0 }));
    const moveFolders = vi.fn(async () => ({ moved: 1, failed: 0 }));
    useEntryStore.setState({ entries: [...ENTRIES, GATEWAY], folders: [...FOLDERS, ARCHIVE], selectedEntryIds: new Set(), moveEntries, moveFolders } as never);
    useTeamStore.setState({ getEffectiveRole: (folderId?: string) => (folderId === "f1" ? "viewer" : "editor") } as never);
    render(<EntryTree />);
    await screen.findByText("Edge");
    return { moveEntries, moveFolders };
  }

  const drop = async (target: string, items: { id: string; kind: "entry" | "folder" }[]) => {
    await act(async () => {
      fireEvent.drop(rowOf(target), { dataTransfer: { getData: () => dragData(null, items) } });
    });
  };

  it("opens the edit dialog of a gateway in a folder the person may edit", async () => {
    await setupRoles();
    const edited = vi.fn();
    const onEdit = (e: Event) => edited((e as CustomEvent).detail);
    document.addEventListener("conduit:edit-entry", onEdit);

    fireEvent.doubleClick(rowOf("Edge"));

    await waitFor(() => expect(edited).toHaveBeenCalledWith("g1"));
    expect(openers.openDashboardForEntry).not.toHaveBeenCalled();
    document.removeEventListener("conduit:edit-entry", onEdit);
  });

  it("shows the info page of a gateway in a folder the person may only view, though they may edit elsewhere", async () => {
    await setupRoles();
    act(() => useEntryStore.setState({ entries: [...ENTRIES, { ...GATEWAY, folder_id: "f1" }] } as never));

    fireEvent.doubleClick(rowOf("Edge"));

    await waitFor(() => expect(openers.openDashboardForEntry).toHaveBeenCalledWith("g1"));
  });

  it("offers Edit on an entry by the role in its folder", async () => {
    await setupRoles();
    expect((await menuFor("db-01")).map((i) => i.id)).toContain("edit");
    expect((await menuFor("web-01")).map((i) => i.id)).not.toContain("edit");
  });

  it("moves only what the role where it now sits allows, and says how much was left", async () => {
    const { moveEntries, moveFolders } = await setupRoles();
    const said = vi.spyOn(toast, "info");

    await drop("Archive", [{ id: "e1", kind: "entry" }, { id: "e3", kind: "entry" }, { id: "f2", kind: "folder" }, { id: "f1", kind: "folder" }]);

    expect(moveEntries).toHaveBeenCalledWith(["e3"], { folder_id: "f9" }, undefined);
    expect(moveFolders).toHaveBeenCalledWith(["f1"], "f9", undefined);
    expect(said).toHaveBeenCalledWith("2 items skipped (circular reference or insufficient permissions)");
    said.mockRestore();
  });
});

describe("EntryTree when the vault in front changes under it to a team one the person may only view", () => {
  const GATEWAY = { id: "g1", name: "Edge", entry_type: "credential", credential_type: "rd_gateway", folder_id: null, sort_order: 2, is_favorite: false } as unknown as EntryMeta;

  async function becomeViewer() {
    setup({ role: "viewer" });
    const moveEntries = vi.fn(async () => ({ moved: 1, failed: 0 }));
    useEntryStore.setState({ entries: [...ENTRIES, GATEWAY], selectedEntryIds: new Set(), moveEntries } as never);
    render(<EntryTree />);
    await screen.findByText("Edge");
    act(() => useVaultStore.setState({ vaultType: "team", teamVaultId: "t1" } as never));
    return { moveEntries };
  }

  it("shows a gateway's info page on double-click instead of its edit dialog", async () => {
    await becomeViewer();

    fireEvent.doubleClick(rowOf("Edge"));

    await waitFor(() => expect(openers.openDashboardForEntry).toHaveBeenCalledWith("g1"));
  });

  it("offers no editing in the menu", async () => {
    await becomeViewer();
    expect((await menuFor("web-01")).map((i) => i.id)).not.toContain("edit");
  });

  it("refuses a move", async () => {
    const { moveEntries } = await becomeViewer();

    await act(async () => {
      fireEvent.drop(rowOf("Production"), { dataTransfer: { getData: () => dragData(null, [{ id: "e3", kind: "entry" }]) } });
    });

    expect(moveEntries).not.toHaveBeenCalled();
  });
});
