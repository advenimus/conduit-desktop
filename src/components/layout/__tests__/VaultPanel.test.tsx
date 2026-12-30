import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import VaultPanel from "../VaultPanel";
import { useAuthStore } from "../../../stores/authStore";
import { useEntryStore } from "../../../stores/entryStore";
import { useShellStore } from "../../../stores/shellStore";
import { useSyncStore } from "../../../stores/syncStore";
import { useTeamStore, type TeamVaultSummary } from "../../../stores/teamStore";
import { useTierStore } from "../../../stores/tierStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useOpenSessionsStore } from "../../../stores/openSessionsStore";
import type { SyncStateResponse, SyncStatus } from "../../../types/sync";
import type { EntryMeta, FolderData } from "../../../types/entry";
import { openKnowledgeView } from "../../../lib/openDashboard";

const showContextMenu = vi.hoisted(() => vi.fn(async (..._args: unknown[]): Promise<string | null> => null));
vi.mock("../../../utils/contextMenu", () => ({ showContextMenu }));
vi.mock("../../../lib/openDashboard", () => ({ openKnowledgeView: vi.fn() }));

// Stores read settings through window.electron while these modules load.
vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const VAULT_PATH = "/tmp/vaults/Acme Infrastructure.conduit";
const LONG_NAME = "A".repeat(30) + "B".repeat(30);

const TEAM_VAULT: TeamVaultSummary = {
  id: "tv1",
  team_id: "t1",
  name: "Acme Team Vault",
  description: null,
  created_by: "u1",
  member_count: 1,
  created_at: "",
  updated_at: "",
};

function syncState(conflictCount = 0): SyncStateResponse {
  const status: SyncStatus = {
    lineageId: "l1",
    fileName: null,
    kind: "up-to-date",
    pauseReason: null,
    waiting: null,
    pendingPublish: false,
    unsyncedOps: 0,
    conflictCount,
    lastSyncedMs: null,
    backoffUntilMs: null,
    sessionBadge: null,
    networkRoot: false,
    prompts: [],
    otherCopies: [],
  };
  return {
    enabled: true,
    killSwitch: false,
    vault: null,
    status,
    deviceLimit: null,
    sideFiles: [],
    notices: [],
    pendingVaults: [],
    softLocked: false,
    ownership: null,
    deviceCap: null,
  };
}

const ENTRIES = [
  { id: "e1", name: "db-01", entry_type: "ssh", folder_id: null, sort_order: 0, is_favorite: true },
  { id: "e2", name: "Runbook", entry_type: "document", folder_id: null, sort_order: 1, is_favorite: false },
] as unknown as EntryMeta[];
const FOLDERS = [{ id: "f1", name: "Production", parent_id: null, sort_order: 0 }] as unknown as FolderData[];

interface Setup {
  signedIn?: "authenticated" | "cached";
  team?: "editor" | "viewer";
  vaultPath?: string;
  trialCard?: boolean;
  trial?: { days: number; urgency: "none" | "moderate" | "urgent" };
  onboarding?: boolean;
  review?: number;
  placement?: "pane" | "rail";
}

function setup(opts: Setup = {}) {
  const team = opts.team;
  useVaultStore.setState({ openVaults: [], activeVaultId: null } as never);
  useVaultStore.setState({
    isUnlocked: true,
    currentVaultPath: opts.vaultPath ?? VAULT_PATH,
    recentVaults: [],
    isNetworkVault: false,
    vaultType: team ? "team" : "personal",
    teamVaultId: team ? TEAM_VAULT.id : null,
    teamSyncState: team ? { status: "synced", lastSyncedAt: null, error: null, pendingChanges: 0 } : null,
    cloudSyncState: null,
    fetchTeamSyncState: vi.fn(async () => undefined),
  } as never);
  useEntryStore.setState({ entries: ENTRIES, folders: FOLDERS, loadAll: vi.fn(async () => undefined) } as never);
  useAuthStore.setState({
    user: opts.signedIn ? ({ id: "u1", email: "ops@example.com" } as never) : null,
    authMode: opts.signedIn ?? "local",
    isTeamMember: Boolean(team) || Boolean(opts.onboarding),
    signOut: vi.fn(async () => undefined),
  } as never);
  useTeamStore.setState({
    team: team || opts.onboarding ? ({ id: "t1" } as never) : null,
    teamVaults: team ? [TEAM_VAULT] : [],
    myRole: opts.onboarding ? "admin" : team ? "member" : null,
    pendingInvitations: [],
    checkInvitations: vi.fn(async () => undefined),
    canCreate: () => team !== "viewer",
    getEffectiveRole: () => team ?? null,
  } as never);
  useTierStore.setState({
    trialEligible: Boolean(opts.trialCard),
    isTrialing: Boolean(opts.trial),
    trialDaysRemaining: opts.trial?.days ?? 0,
    trialUrgency: opts.trial?.urgency ?? "none",
  } as never);
  useSyncStore.setState({ state: team ? null : syncState(opts.review ?? 0) } as never);
  return render(<VaultPanel placement={opts.placement ?? "pane"} />);
}

const header = () => document.querySelector("[data-cv-sidebar-header]") as HTMLElement;
const section = () => document.querySelector("[data-cv-vault-section]") as HTMLElement;
const sectionToggle = () => section().querySelector("[data-cv-vault-toggle]") as HTMLButtonElement;
const switcherButton = () => header().querySelector("[data-cv-vault-switcher]") as HTMLButtonElement;
const footer = () => document.querySelector("[data-cv-sidebar-footer]") as HTMLElement;
const buttonsIn = (el: HTMLElement) => [...el.querySelectorAll("button")];
const describeButton = (b: HTMLButtonElement) => ({
  text: b.textContent?.trim() || undefined,
  title: b.getAttribute("title") ?? undefined,
  aria: b.getAttribute("aria-label") ?? undefined,
  pressed: b.getAttribute("aria-pressed") ?? undefined,
});

beforeEach(() => {
  localStorage.clear();
  showContextMenu.mockReset();
  showContextMenu.mockResolvedValue(null);
  vi.stubGlobal("electron", {
    invoke: vi.fn(async () => null),
    on: vi.fn(() => () => undefined),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("VaultPanel header", () => {
  it("names the panel Vaults and keeps today's controls, then Hide vaults", () => {
    setup();
    expect(header().className).toContain("h-tabstrip");
    expect(header().hasAttribute("data-cv-titlebar")).toBe(true);
    expect(within(header()).getByText("Vaults")).toBeTruthy();
    expect(buttonsIn(header()).map(describeButton)).toEqual([
      { title: "Show favorites only", aria: "Show favorites only", text: undefined, pressed: undefined },
      { title: "New entry (Ctrl+E)", aria: "New entry", text: undefined, pressed: undefined },
      { title: "New folder (Ctrl+Shift+N)", aria: "New folder", text: undefined, pressed: undefined },
      { title: "Open or create a vault", aria: "Open or create a vault", text: undefined, pressed: undefined },
      { title: "Hide vaults (Ctrl+B)", aria: "Hide vaults", text: undefined, pressed: undefined },
    ]);
  });

  it("hides the vault panel from its header", () => {
    useShellStore.setState({ chatsOpen: true, vaultsOpen: true, viewportWidth: 1440, vaultWidth: 288 });
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Hide vaults" }));
    expect(useShellStore.getState().vaultsOpen).toBe(false);
  });

  it("in the rail, has no header row: the switch names the panel and the controls end the search row", () => {
    setup({ placement: "rail" });
    expect(header()).toBeNull();
    expect(screen.queryByText("Vaults")).toBeNull();
    expect(screen.queryByRole("button", { name: "Hide vaults" })).toBeNull();
    const search = document.querySelector("[data-cv-sidebar-search]") as HTMLElement;
    expect(search.firstElementChild?.querySelector("input")).toBe(screen.getByRole("textbox", { name: "Search all open vaults" }));
    expect(buttonsIn(search).map((b) => b.getAttribute("aria-label"))).toEqual([
      "Show favorites only",
      "New entry",
      "New folder",
      "Open or create a vault",
    ]);
  });

  it("lists no open sessions: they sit under their chats in the Chats list", () => {
    useOpenSessionsStore.setState({
      sessions: [{ sessionId: "s-1", name: "nas-01", connectionType: "ssh", vault: null, entryId: null, openedBy: { kind: "manual" }, takenOver: false }],
    });
    setup();
    expect(screen.queryByRole("region", { name: "Open sessions" })).toBeNull();
    expect(document.querySelector("[data-cv-open-session]")).toBeNull();
    useOpenSessionsStore.setState({ sessions: [] });
  });

  it("gives the open vault its own section, named by its file, with the file on hover", () => {
    setup();
    expect(section().querySelector("[data-cv-vault-title]")!.textContent).toBe("Acme Infrastructure");
    expect(sectionToggle().title).toBe(`Acme Infrastructure\n${VAULT_PATH}`);
  });

  it("keeps a long vault name on one line cut with an ellipsis, never broken mid-word, and shows it whole on hover", () => {
    setup({ vaultPath: `/tmp/vaults/${LONG_NAME}.conduit` });
    const name = within(sectionToggle()).getByText(LONG_NAME);
    expect(name.className).toMatch(/\btruncate\b/);
    expect(name.className).not.toMatch(/\b(line-clamp-\d|wrap-anywhere|break-all)\b/);
    expect(sectionToggle().title.split("\n")[0]).toBe(LONG_NAME);
    expect(sectionToggle().className).toMatch(/\bmin-w-0\b/);
    const switcher = switcherButton();

    const events: string[] = [];
    const record = (e: Event) => events.push(e.type);
    document.addEventListener("conduit:new-entry", record);
    document.addEventListener("conduit:new-folder", record);
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    fireEvent.click(screen.getByRole("button", { name: "Show favorites only" }));
    expect(screen.getByRole("button", { name: "Show all entries" })).toBeTruthy();
    fireEvent.click(switcher);
    expect(screen.getByText(`Lock ${LONG_NAME}`)).toBeTruthy();
    fireEvent.click(switcher);

    expect(events).toEqual(["conduit:new-folder"]);
    expect(showContextMenu).toHaveBeenCalledTimes(1);
    document.removeEventListener("conduit:new-entry", record);
    document.removeEventListener("conduit:new-folder", record);
  });

  it("draws the favorites filter as a filled star in the favorite color while it is on", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Show favorites only" }));
    const on = screen.getByRole("button", { name: "Show all entries" });
    expect(on.className).toContain("text-favorite");
    expect(on.className).not.toContain("text-ink-muted");
    expect(within(footer()).getByText("1 favorite")).toBeTruthy();
  });

  it("disables both create buttons on a view-only team vault", () => {
    setup({ team: "viewer", signedIn: "authenticated" });
    const entry = screen.getByRole("button", { name: "New entry" }) as HTMLButtonElement;
    const folder = screen.getByRole("button", { name: "New folder" }) as HTMLButtonElement;
    expect(entry.disabled && folder.disabled).toBe(true);
    expect(entry.title).toBe("View-only access");
    expect(folder.title).toBe("View-only access");
  });
});

type MenuItem = { id: string; label: string; type?: string; children?: MenuItem[] };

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

const treeArea = () => document.querySelector("[data-cv-sidebar-tree]") as HTMLElement;
const lastMenu = () => showContextMenu.mock.calls[showContextMenu.mock.calls.length - 1] as unknown[];
const ids = (items: unknown) => (items as MenuItem[]).map((i) => (i.type === "separator" ? "sep" : i.id));

describe("VaultPanel list", () => {
  it("keeps the scroll bar's room free also without one, so the trays line up with the search field", () => {
    setup();
    expect(treeArea()).toHaveClass("[scrollbar-gutter:stable]", "pl-3", "pr-1");
  });

  it("stops the fading scroll bar's value before it reaches the rows, which would all be styled again each frame", () => {
    setup();
    expect(treeArea().children).toHaveLength(1);
    expect(treeArea().firstElementChild).toHaveClass("[--sb-opacity:0]");
  });
});

describe("VaultPanel edges", () => {
  it("draws a line over the rows only while some of them are scrolled away", () => {
    setup();
    const line = document.querySelector("[data-cv-sidebar-scroll-line]")!;
    expect(line).toHaveClass("bg-hairline", "opacity-0", "peer-data-scrolled:opacity-100");
    expect(line.previousElementSibling).toBe(treeArea());
    expect(treeArea()).toHaveClass("peer");
    for (const [top, scrolled] of [[40, true], [0, false]] as const) {
      treeArea().scrollTop = top;
      fireEvent.scroll(treeArea());
      expect(treeArea().hasAttribute("data-scrolled")).toBe(scrolled);
    }
  });

  it("ends at a foot of 32px with its line, as the chats do, so both lines are one", () => {
    setup();
    expect(footer()).toHaveClass("h-8", "border-t", "border-hairline");
  });
});

describe("VaultPanel create menus", () => {
  it("opens the + menu under the button with every type, the type picker and New Folder", async () => {
    setup();
    const plus = screen.getByRole("button", { name: "New entry" });
    expect(plus.getAttribute("aria-haspopup")).toBe("menu");
    await act(async () => {
      fireEvent.click(plus);
    });
    const [x, y, items, options] = lastMenu();
    const rect = plus.getBoundingClientRect();
    expect([x, y, options]).toEqual([rect.right, rect.bottom, { anchorRight: true }]);
    expect(ids(items)).toEqual([
      "new_entry:ssh", "new_entry:rdp", "new_entry:vnc", "new_entry:web", "new_entry:credential:rd_gateway", "sep",
      "new_entry:document", "sep", "new_entry:command", "sep",
      "new_entry:credential:generic", "new_entry:credential:ssh_key", "sep",
      "new_entry:pick", "new_folder",
    ]);
  });

  it("creates at the top level from the + menu, or opens the type picker", async () => {
    setup();
    const { events, stop } = recordCreateEvents();
    for (const choice of ["new_entry:ssh", "new_entry:pick", "new_folder"]) {
      showContextMenu.mockResolvedValueOnce(choice);
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "New entry" }));
      });
    }
    stop();
    expect(events).toEqual([
      { type: "conduit:new-entry", detail: { folderId: null, type: "ssh" } },
      { type: "conduit:new-entry", detail: { folderId: null } },
      { type: "conduit:new-folder", detail: { parentId: null } },
    ]);
  });

  it("opens New Entry and New Folder on the tree's blank space and creates at the top level", async () => {
    setup();
    const { events, stop } = recordCreateEvents();
    showContextMenu.mockResolvedValueOnce("new_entry:vnc");
    await act(async () => {
      fireEvent.contextMenu(treeArea(), { clientX: 40, clientY: 300 });
    });
    const [x, y, items] = lastMenu();
    expect([x, y]).toEqual([40, 300]);
    expect(ids(items)).toEqual(["new_entry", "new_folder"]);
    expect((items as MenuItem[])[0].children!.length).toBeGreaterThan(0);
    showContextMenu.mockResolvedValueOnce("new_folder");
    await act(async () => {
      fireEvent.contextMenu(treeArea());
    });
    stop();
    expect(events).toEqual([
      { type: "conduit:new-entry", detail: { folderId: null, type: "vnc" } },
      { type: "conduit:new-folder", detail: { parentId: null } },
    ]);
  });

  it("works on an empty vault, where the tree draws only its hint", async () => {
    setup();
    act(() => useEntryStore.setState({ entries: [], folders: [] } as never));
    await act(async () => {
      fireEvent.contextMenu(screen.getByText(/No entries yet/));
    });
    expect(ids(lastMenu()[2])).toEqual(["new_entry", "new_folder"]);
  });

  it("leaves a row's own menu alone", async () => {
    setup();
    await act(async () => {
      fireEvent.contextMenu(screen.getByText("Runbook"));
    });
    expect(showContextMenu).toHaveBeenCalledTimes(1);
    expect(ids(lastMenu()[2])).not.toEqual(["new_entry", "new_folder"]);
  });

  it("shows a team viewer only a view-only note on blank space", async () => {
    setup({ team: "viewer", signedIn: "authenticated" });
    await act(async () => {
      fireEvent.contextMenu(treeArea());
    });
    expect(lastMenu()[2]).toEqual([{ id: "view_only", label: "View-only access", type: "header" }]);
  });
});

describe("VaultPanel vault switcher menu", () => {
  it("opens from the header's vault button in a popover with its rows as buttons", () => {
    setup();
    fireEvent.click(switcherButton());
    const menu = document.body.querySelector("[data-context-menu]") as HTMLElement;
    const panel = menu.parentElement as HTMLElement;
    expect(panel.className).toContain("w-80");
    expect(panel.className).toContain("bg-overlay");
    expect(menu.textContent).toContain("Personal vaults");
    expect(menu.className).not.toContain("uppercase");
    expect(buttonsIn(menu).map((b) => b.textContent?.trim())).toEqual([
      "Acme Infrastructure",
      "New vault...",
      "Open vault file...",
      "Address on the right",
      "Lock Acme Infrastructure",
    ]);
  });

  it("closes on Escape and gives focus back to the vault button", async () => {
    setup();
    fireEvent.click(switcherButton());
    expect(document.body.querySelector("[data-context-menu]")).not.toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(switcherButton().getAttribute("aria-expanded")).toBe("false"));
    await waitFor(() => expect(document.activeElement).toBe(switcherButton()));
  });
});

describe("VaultPanel body", () => {
  it("keeps the search field, its placeholder and the clear button", () => {
    setup();
    const search = document.querySelector("[data-cv-sidebar-search]") as HTMLElement;
    const input = within(search).getByPlaceholderText("Search all open vaults") as HTMLInputElement;
    expect(within(search).queryByRole("button", { name: "Clear search" })).toBeNull();
    fireEvent.change(input, { target: { value: "web" } });
    const clear = within(search).getByRole("button", { name: "Clear search" });
    expect(clear.title).toBe("Clear search");
    fireEvent.click(clear);
    expect(input.value).toBe("");
    fireEvent.change(input, { target: { value: "db" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
  });

  it("keeps the search field a full 12px in from both sides of the panel", () => {
    setup();
    const search = document.querySelector("[data-cv-sidebar-search]") as HTMLElement;
    expect(search).toHaveClass("px-3");
    expect(search).not.toHaveClass("px-2");
  });

  it("keeps 8px between its header and the search field under it", () => {
    setup();
    expect(header()).toHaveClass("mb-2");
  });

  it("orders the rows: header, search, vaults, footer", () => {
    setup();
    const panel = document.querySelector("[data-sidebar-panel]") as HTMLElement;
    const rows = [...panel.children] as HTMLElement[];
    const index = (el: Element | null) => rows.findIndex((r) => r === el || r.contains(el));
    const head = index(header());
    const search = index(document.querySelector("[data-cv-sidebar-search]"));
    const tree = index(screen.getByText("db-01"));
    const foot = index(footer());
    expect(head).toBeLessThan(search);
    expect(search).toBeLessThan(tree);
    expect(tree).toBeLessThan(foot);
    expect(foot).toBe(rows.length - 1);
  });
});

describe("VaultPanel footer", () => {
  it("counts nothing while no vault is open", () => {
    setup();
    expect(footer().querySelector("[data-cv-vaults-count]")?.textContent).toBe("2 entries");
    act(() => useVaultStore.setState({ openVaults: [], isUnlocked: false } as never));
    expect(footer().querySelector("[data-cv-vaults-count]")).toBeNull();
    expect(footer().textContent).not.toMatch(/entries|entry/);
  });

  it("keeps only what describes the vaults: the count, Knowledge and the sync buttons, on one row", () => {
    setup({ signedIn: "authenticated" });
    expect(footer()).toHaveClass("flex", "h-8", "border-hairline");
    expect(footer().className).not.toContain("flex-wrap");
    expect(footer().firstElementChild?.textContent).toBe("2 entries");
    expect(buttonsIn(footer()).map(describeButton)).toEqual([
      { aria: "Knowledge", title: "Knowledge", text: undefined, pressed: undefined },
      { aria: "Sync for Acme Infrastructure: Up to date", title: expect.stringContaining("Up to date"), text: undefined, pressed: undefined },
    ]);
  });

  it("opens Knowledge from the first icon after the count", () => {
    setup();
    const knowledge = screen.getByRole("button", { name: "Knowledge" });
    expect(buttonsIn(footer())[0]).toBe(knowledge);
    expect(footer().firstElementChild?.nextElementSibling).toBe(knowledge);
    fireEvent.click(screen.getByRole("button", { name: "Knowledge" }));
    expect(openKnowledgeView).toHaveBeenCalledTimes(1);
  });

  it("keeps Knowledge reachable with no vault open", () => {
    setup();
    act(() => useVaultStore.setState({ openVaults: [], isUnlocked: false } as never));
    expect(footer().querySelector("[data-cv-vaults-count]")).toBeNull();
    expect(screen.getByRole("button", { name: "Knowledge" })).toBeInTheDocument();
  });

  it("leaves Home, Settings, the account and Sign Out to the account footer under the chats", () => {
    setup({ signedIn: "authenticated" });
    expect(document.querySelector("[data-sidebar-panel]")!.querySelector("[data-cv-account-footer]")).toBeNull();
    for (const name of ["Home", "Settings", "Sign out", "ops@example.com", "Sign in to start a free Pro trial"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByRole("heading", { name: "Sign out of Conduit?" })).toBeNull();
  });

  it("opens Settings > Sync from the sync button", () => {
    setup();
    const tabs: unknown[] = [];
    const record = (e: Event) => tabs.push((e as CustomEvent).detail);
    document.addEventListener("conduit:settings", record);
    fireEvent.click(screen.getByRole("button", { name: "Sync for Acme Infrastructure: Up to date" }));
    document.removeEventListener("conduit:settings", record);
    expect(tabs).toEqual([{ tab: "sync" }]);
  });

  it("shows the review button with its title and hook", () => {
    setup({ review: 3 });
    const review = within(footer()).getByText("3 to review").closest("button") as HTMLButtonElement;
    expect(review).not.toBeNull();
    expect(review.title).toBe("Review changes from your other devices");
    expect(review.hasAttribute("data-cv-review-button")).toBe(true);
  });
});

describe("VaultPanel team vault", () => {
  it("marks the team vault with its team glyph alone, no accent edge or tint, and puts its members and access in its own section", () => {
    setup({ team: "editor", signedIn: "authenticated" });
    expect(section().className).not.toMatch(/border-l|team-border/);
    expect((section().querySelector("[data-cv-vault-head]") as HTMLElement).className).not.toContain("bg-team");
    expect(section().querySelector("[data-cv-vault-title]")!.textContent).toBe("Acme Team Vault");
    expect(within(section()).getByTitle("Team vault")).toBeTruthy();
    expect(sectionToggle().title).toBe("Acme Team Vault");

    const settings = within(section()).getByRole("button", { name: "Members and access: Acme Team Vault" });
    expect(settings.title).toBe("Members and access. Synced");
    expect(header().nextElementSibling!.nextElementSibling?.className ?? "").not.toContain("h-section");

    const teamSync = within(footer()).getByTitle(/^Acme Team Vault: Team vault synced/);
    expect(teamSync.tagName).toBe("DIV");
    expect(teamSync.className).toContain("text-ink-muted");
  });

  it("opens the team vault's members and access from its section", async () => {
    setup({ team: "editor", signedIn: "authenticated" });
    const opened = vi.fn();
    document.addEventListener("conduit:vault-settings", opened);
    fireEvent.click(within(section()).getByRole("button", { name: "Members and access: Acme Team Vault" }));
    await waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
    document.removeEventListener("conduit:vault-settings", opened);
  });
});

describe("VaultPanel notes", () => {
  const notes = () => document.querySelector("[data-cv-sidebar-notes]") as HTMLElement;

  it("offers the trial as one quiet line above the footer and dismisses it", () => {
    setup({ signedIn: "authenticated", trialCard: true });
    const line = screen.getByText("Pro is free for 30 days");
    expect(notes().contains(line)).toBe(true);
    expect(notes().nextElementSibling).toBe(footer());
    expect(notes().querySelector("[class*='-bg']")).toBeNull();
    expect(buttonsIn(notes()).map(describeButton)).toEqual([
      { text: "Start free trial", title: undefined, aria: undefined, pressed: undefined },
      { title: "Dismiss", aria: "Dismiss", text: undefined, pressed: undefined },
    ]);
    expect(buttonsIn(notes())[0].className).not.toContain("bg-btn-primary");
    const tree = screen.getByText("db-01");
    expect(tree.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(within(notes()).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Pro is free for 30 days")).toBeNull();
    expect(localStorage.getItem("conduit:trial-promo-dismissed")).toBe("true");
  });

  it("shows the trial day count above the footer with the tone on the icon only", () => {
    setup({ signedIn: "authenticated", trial: { days: 5, urgency: "none" } });
    const line = screen.getByText("Pro trial: 5 days left");
    expect(notes().contains(line)).toBe(true);
    expect(notes().nextElementSibling).toBe(footer());
    expect(notes().innerHTML).not.toContain("bg-info-fill");
  });

  it("colors an urgent trial icon as danger and says 1 day", () => {
    setup({ signedIn: "authenticated", trial: { days: 1, urgency: "urgent" } });
    screen.getByText("Pro trial: 1 day left");
    expect(notes().querySelector(".text-danger")).not.toBeNull();
    expect(notes().innerHTML).not.toContain("bg-danger-fill");
  });

  it("offers the first team vault as a quiet line and dismisses it", () => {
    setup({ signedIn: "authenticated", onboarding: true });
    const create = within(notes()).getByRole("button", { name: "Create team vault" });
    expect(create.title).toBe("Share credentials with your team");
    expect(buttonsIn(notes()).map((b) => b.textContent?.trim() || b.title)).toEqual(["Create team vault", "Dismiss"]);
    fireEvent.click(within(notes()).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Create team vault")).toBeNull();
    expect(localStorage.getItem("conduit:team-onboarding-dismissed")).toBe("true");
  });
});
