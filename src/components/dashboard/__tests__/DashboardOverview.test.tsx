import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import DashboardOverview from "../DashboardOverview";
import { resetHomeSettings } from "../home/useHomeSettings";
import { resetHomeFeeds } from "../home/homeFeeds";
import { HOME_SECTION_IDS } from "../../../types/dashboard";
import { dashboardApi } from "../../../lib/dashboardApi";
import { useAuthStore } from "../../../stores/authStore";
import { useEntryStore } from "../../../stores/entryStore";
import { useSessionStore } from "../../../stores/sessionStore";
import { useTierStore } from "../../../stores/tierStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { showNewChat } from "../../../lib/showChat";
import type { HomeSectionId } from "../../../types/dashboard";
import { entry, folder, minutesAgo, rowParts } from "./fixtures";
import { seedHomeStores, type SeededVault } from "../home/__tests__/homeTestStores";

// Stores read settings through window.electron while these modules load.
const invoke = vi.hoisted(() => {
  const fn = vi.fn(async (_channel: string, _args?: unknown): Promise<unknown> => null);
  Object.assign(globalThis, { electron: { invoke: fn, on: () => () => undefined } });
  return fn;
});
vi.mock("../../../lib/dashboardApi", () => ({
  dashboardApi: {
    historyRecent: vi.fn(),
    historyClear: vi.fn(),
    passwordAges: vi.fn(),
    aiActivity: vi.fn(),
  },
}));

vi.mock("../../../lib/showChat", () => ({ showNewChat: vi.fn(), showChat: vi.fn() }));

const api = vi.mocked(dashboardApi);

const ENTRIES = [
  entry({ id: "w", name: "Intranet Status", entry_type: "web", is_favorite: true, tags: ["prod"] }),
  entry({ id: "s", name: "web-01", entry_type: "ssh", is_favorite: true }),
  entry({ id: "k", name: "deploy-job", entry_type: "command" }),
  entry({ id: "d", name: "Runbook", entry_type: "document" }),
  entry({ id: "c", name: "Domain Admin", entry_type: "credential" }),
];

let actions: ReturnType<typeof seedHomeStores>;

interface Setup {
  hidden?: HomeSectionId[];
  entries?: typeof ENTRIES;
  folders?: ReturnType<typeof folder>[];
  /** Several open vaults; the first is in front. */
  vaults?: SeededVault[];
  maxConnections?: number;
  trialDays?: number;
}

async function setup(opts: Setup & { active?: boolean } = {}) {
  invoke.mockImplementation(async (channel: string) => (channel === "ui_state_get" ? { hidden: opts.hidden ?? [] } : null));
  actions = seedHomeStores({
    vaults: opts.vaults ?? [
      {
        id: "L1",
        name: "Work",
        entries: opts.entries ?? ENTRIES,
        folders: opts.folders ?? [folder({ id: "f1", name: "Production" }), folder({ id: "f2", name: "Staging" })],
      },
    ],
  });
  useSessionStore.setState({
    sessions: [
      { id: "__home__", type: "dashboard", title: "Home", status: "connected" },
      { id: "t1", type: "local_shell", title: "Terminal", status: "connected" },
    ],
  });
  useVaultStore.setState({
    credentials: [{ id: "c" }],
    localBackupState: { status: "idle", lastBackedUpAt: null, error: null, enabled: false, backupPath: null, retentionDays: 7 },
  } as never);
  useTierStore.setState({
    maxConnections: opts.maxConnections ?? -1,
    isTrialing: opts.trialDays !== undefined,
    trialDaysRemaining: opts.trialDays ?? 0,
  } as never);
  useAuthStore.setState({ authMode: "local", profile: { display_name: "Chris Smith" } } as never);
  const view = render(<DashboardOverview active={opts.active ?? true} />);
  await act(async () => undefined);
  return view;
}

const cardTitles = () => screen.queryAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const card = (title: string) => screen.getByRole("heading", { level: 3, name: title }).closest("section") as HTMLElement;
const counts = () => document.querySelector("[data-cv-home-counts]")?.textContent;

const WORK: SeededVault = { id: "L1", name: "Work", entries: ENTRIES.slice(0, 3), folders: [folder({ id: "f1", name: "Production" })] };
const LAB: SeededVault = { id: "L2", name: "Lab", entries: [entry({ id: "lab1", name: "lab-dc", entry_type: "rdp", is_favorite: true })] };

beforeEach(() => {
  resetHomeSettings();
  resetHomeFeeds();
  vi.mocked(showNewChat).mockReset();
  api.historyRecent.mockResolvedValue([
    { entryId: "s", protocol: "ssh", lastStartedAt: minutesAgo(5), lastEndedAt: null, lastDurationMs: null, lastOutcome: "closed", count: 3 },
  ]);
  api.passwordAges.mockResolvedValue([{ entryId: "c", setAt: minutesAgo(60 * 24 * 400), source: "created" }]);
  api.aiActivity.mockResolvedValue({ items: [{ at: minutesAgo(2), tool: "terminal_execute", outcome: "success", durationMs: 5, entryId: "s", sessionId: null }], logFound: true });
});

afterEach(() => {
  vi.restoreAllMocks();
  resetHomeSettings();
});

describe("DashboardOverview (Home)", () => {
  it("sits on the editor surface in one 720 column", async () => {
    const { container } = await setup();
    expect(container.firstElementChild).toHaveClass("bg-editor", "@container");
    expect(container.firstElementChild).toHaveAttribute("data-cv-home");
    expect(container.querySelector(".max-w-content.mx-auto")).not.toBeNull();
    expect(container.querySelector(".grid")).toBeNull();
  });

  it("says so when every section is hidden", async () => {
    await setup({ hidden: [...HOME_SECTION_IDS] });
    await screen.findByText("All sections are hidden. Use Customize to show them.");
    expect(screen.getByText("All sections are hidden. Use Customize to show them.")).toHaveClass("text-body", "text-ink-muted");
    expect(cardTitles()).toEqual([]);
    expect(screen.getByRole("button", { name: "Customize" })).toBeInTheDocument();
  });

  it("does not poll AI activity or load history while the Home tab is behind another tab", async () => {
    api.aiActivity.mockClear();
    api.historyRecent.mockClear();
    await setup({ active: false });
    await act(async () => undefined);
    expect(api.aiActivity).not.toHaveBeenCalled();
    expect(api.historyRecent).not.toHaveBeenCalled();
  });

  it("titles Home with the vault name, no greeting, with the counts line and Customize on the right", async () => {
    await setup();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Work");
    expect(screen.queryByText(/Welcome/)).toBeNull();
    expect(counts()).toBe("5 entries and 2 folders");
    expect(document.querySelector("[data-cv-home-counts]")!.parentElement).toHaveClass("text-meta", "text-ink-muted");
    expect(screen.getByRole("button", { name: "Customize" })).toHaveClass("h-control-sm");
  });

  it("titles Home \"Home\" and counts each open vault by name when several are open", async () => {
    await setup({ vaults: [WORK, LAB] });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Home");
    expect(counts()).toBe("Work: 3 entries · Lab: 1 entry");
  });

  it("counts only unlocked vaults", async () => {
    await setup({ vaults: [WORK, { ...LAB, unlocked: false }] });
    expect(counts()).toBe("3 entries and 1 folder");
  });

  it("leads with Needs attention, then the lists, each a plain section", async () => {
    await setup({ maxConnections: 3 });
    await screen.findByText("Recently connected");
    await screen.findByText("Agent activity");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(cardTitles()).toEqual(["Needs attention", "Recently connected", "Favorites", "Agent activity"]);
    for (const title of cardTitles()) expect(card(title as string).className).not.toMatch(/border|bg-overlay/);
  });

  it("has no Open now, Vault status or Overview cards and no quick bar", async () => {
    await setup({ maxConnections: 3, trialDays: 2 });
    await screen.findByText("Agent activity");
    for (const gone of ["Open now", "Vault status", "Overview"]) expect(cardTitles()).not.toContain(gone);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Quick Connect/ })).toBeNull();
  });

  it("hides sections that are turned off, and ignores the ids of sections Home no longer has", async () => {
    await setup({ hidden: ["quick", "open-now", "favorites"] as unknown as HomeSectionId[] });
    await screen.findByText("Recently connected");
    await waitFor(() => expect(cardTitles()).toEqual(["Needs attention", "Recently connected", "Agent activity"]));
  });

  it("puts agent edits that wait for review right after Needs attention, and agent learnings last otherwise", async () => {
    const edited = (id: string) =>
      entry({
        id,
        name: `Article ${id}`,
        entry_type: "document",
        config: {
          content: "x",
          kb: { v: 1, scope: "vault", kind: "facts", summary: "", pinned: false, status: "active", author: { kind: "user" }, last_editor: { kind: "agent", name: "Codex", at: minutesAgo(3) } },
        },
      });
    await setup({ maxConnections: 3, vaults: [{ id: "L1", name: "Work", entries: ENTRIES, hiddenEntries: [edited("a1"), edited("a2")] }] });
    await screen.findByText("Agent activity");
    expect(cardTitles()).toEqual(["Needs attention", "Needs review", "Recently connected", "Favorites", "Agent activity"]);
    expect(within(card("Needs review")).getByText("2 agent edits to review")).toBeInTheDocument();
  });

  it("hides sections that have nothing to show", async () => {
    api.historyRecent.mockResolvedValue([]);
    api.passwordAges.mockResolvedValue([]);
    api.aiActivity.mockResolvedValue({ items: [], logFound: false });
    await setup({ entries: ENTRIES.map((e) => ({ ...e, is_favorite: false })) });
    act(() => useSessionStore.setState({ sessions: [] }));
    await act(async () => undefined);
    expect(cardTitles()).toEqual([]);
  });

  it("draws favorites with the type glyph and no right-hand label, opens on a single click and offers the row actions", async () => {
    await setup();
    const favorites = card("Favorites");
    const rows = within(favorites).getAllByRole("button").filter((b) => !b.hasAttribute("aria-label"));
    expect(rows.map(rowParts)).toEqual([
      { label: "Intranet Status", meta: null },
      { label: "web-01", meta: null },
    ]);
    fireEvent.click(rows[1]);
    await waitFor(() => expect(actions.openEntry).toHaveBeenCalledWith("s", "L1"));
    expect(actions.setSelectedEntry).not.toHaveBeenCalled();
    expect(within(favorites).getAllByRole("button", { name: "Copy password" })).toHaveLength(2);
    expect(within(favorites).getAllByRole("button", { name: "View info" })).toHaveLength(2);
  });

  it("names the vault on favorites and counts from every open vault", async () => {
    await setup({ vaults: [WORK, LAB] });
    const rows = within(card("Favorites")).getAllByRole("button").filter((b) => !b.hasAttribute("aria-label"));
    expect(rows.map(rowParts)).toEqual([
      { label: "Intranet Status", meta: null, vault: "Work" },
      { label: "web-01", meta: null, vault: "Work" },
      { label: "lab-dc", meta: null, vault: "Lab" },
    ]);
  });

  it("hides Copy password on a favorite the plan locks", async () => {
    await setup();
    act(() => useTierStore.setState({ lockedEntryIds: new Set(["s"]) } as never));
    const favorites = card("Favorites");
    expect(within(favorites).getAllByRole("button", { name: "Copy password" })).toHaveLength(1);
    expect(within(favorites).getAllByRole("button", { name: "View info" })).toHaveLength(2);
  });

  it("shows the welcome block while no open vault has an entry or folder", async () => {
    await setup({ entries: [], folders: [] });
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("No entries yet");
    expect(screen.getByRole("button", { name: "Start a chat" })).toHaveClass("bg-btn-primary");
    expect(screen.getByRole("button", { name: "New entry" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Quick Connect" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });

  it("starts a chat from the welcome block", async () => {
    await setup({ entries: [], folders: [] });
    fireEvent.click(screen.getByRole("button", { name: "Start a chat" }));
    expect(showNewChat).toHaveBeenCalledTimes(1);
  });

  it("shows the welcome block when several open vaults are all empty, and Home once one has an entry", async () => {
    await setup({ vaults: [{ id: "L1", name: "Work", entries: [] }, { id: "L2", name: "Lab", entries: [] }] });
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("No entries yet");
    act(() => seedHomeStores({ vaults: [{ id: "L1", name: "Work", entries: [] }, LAB] }));
    await act(async () => undefined);
    expect(screen.queryByText("No entries yet")).toBeNull();
    expect(counts()).toBe("Work: 0 entries · Lab: 1 entry");
  });

  it("shows Home, not the welcome block, for a vault with folders but no entries", async () => {
    await setup({ entries: [], folders: [folder({ id: "f1", name: "Production" })] });
    expect(screen.queryByText("No entries yet")).toBeNull();
    expect(counts()).toBe("0 entries and 1 folder");
  });

  it("treats null or missing entries, folders and credentials as empty", async () => {
    await setup();
    act(() => {
      useEntryStore.setState({ entries: null, folders: undefined } as never);
      useVaultStore.setState({ credentials: null } as never);
    });
    await act(async () => undefined);
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent("No entries yet");

    act(() => useEntryStore.setState({ entries: ENTRIES.map((e) => ({ ...e, tags: null })), folders: null } as never));
    await act(async () => undefined);
    expect(counts()).toBe("5 entries");
  });

  it("reloads Recently connected after Clear connection history", async () => {
    api.historyClear.mockResolvedValue({ deleted: 1 });
    await setup();
    await screen.findByText("Recently connected");
    const before = api.historyRecent.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Customize" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear connection history..." }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Clear history" }));
    await waitFor(() => expect(api.historyRecent.mock.calls.length).toBe(before + 1));
  });

  it("loads Recently connected from every open vault", async () => {
    api.historyRecent.mockClear();
    await setup({ vaults: [WORK, LAB] });
    await screen.findByText("Recently connected");
    expect(api.historyRecent.mock.calls.map(([, vaultId]) => vaultId).sort()).toEqual(["L1", "L2"]);
  });
});
