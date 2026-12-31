import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import DashboardOverview from "../DashboardOverview";
import { resetHomeSettings } from "../home/useHomeSettings";
import { resetArrivals } from "../home/arrive";
import { bumpHistoryVersion, resetHomeFeeds } from "../home/homeFeeds";
import { HOME_SECTION_IDS } from "../../../types/dashboard";
import { dashboardApi } from "../../../lib/dashboardApi";
import { useAuthStore } from "../../../stores/authStore";
import { useEntryStore } from "../../../stores/entryStore";
import { useOpenSessionsStore, type OpenSession } from "../../../stores/openSessionsStore";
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

const open = (sessionId: string, entryId: string): OpenSession => ({
  sessionId, name: sessionId, connectionType: "ssh", vault: { kind: "personal", vaultId: "L1" }, entryId, openedBy: { kind: "manual" }, takenOver: false,
});

const cardTitles = () => screen.queryAllByRole("heading", { level: 3 }).map((h) => h.textContent);
const card = (title: string) => screen.getByRole("heading", { level: 3, name: title }).closest("section") as HTMLElement;
const counts = () => document.querySelector("[data-cv-home-counts]")?.textContent;

const WORK: SeededVault = { id: "L1", name: "Work", entries: ENTRIES.slice(0, 3), folders: [folder({ id: "f1", name: "Production" })] };
const LAB: SeededVault = { id: "L2", name: "Lab", entries: [entry({ id: "lab1", name: "lab-dc", entry_type: "rdp", is_favorite: true })] };

beforeEach(() => {
  resetHomeSettings();
  resetHomeFeeds();
  resetArrivals();
  useOpenSessionsStore.setState({ sessions: [] });
  api.passwordAges.mockClear();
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
  it("is one page up to 980 wide on the sheet", async () => {
    const { container } = await setup();
    expect(container.firstElementChild).toHaveClass("bg-sheet", "@container");
    expect(container.firstElementChild).toHaveAttribute("data-cv-home");
    const page = container.querySelector(".max-w-page.mx-auto");
    // The scroll bar's own 8px make the right margin equal to the left one.
    expect(page).toHaveClass("pl-4", "pr-2", "@xl:pl-8", "@xl:pr-6");
    expect(container.firstElementChild).toHaveClass("scrollbar-autohide", "[scrollbar-gutter:stable]");
    expect(page).toHaveClass("[--sb-opacity:0]");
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
    expect(screen.getByRole("button", { name: "Customize" })).toHaveClass("h-control", "border-plate-line");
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

  it("leads with Needs attention, then what is open, then the ways back", async () => {
    await setup({ maxConnections: 3 });
    act(() => useOpenSessionsStore.setState({ sessions: [open("live", "k")] }));
    await screen.findByText("Agent activity");
    expect(cardTitles()).toEqual(["Needs attention", "Open now", "Favorites", "Recently connected", "Agent activity"]);
    expect(card("Needs attention")).toHaveAttribute("data-cv-home-section", "Needs attention");
    expect(screen.getByRole("heading", { name: "Needs attention" }).parentElement).toHaveClass("sr-only");
  });

  it("puts Recently connected and Agent activity in one row, and lets the one that is left have it", async () => {
    await setup();
    const row = card("Recently connected").parentElement as HTMLElement;
    expect(card("Agent activity").parentElement).toBe(row);
    expect(row.children).toHaveLength(2);
    act(() => useEntryStore.setState({ entries: ENTRIES.filter((e) => e.id !== "s") } as never));
    expect([...row.children]).toEqual([card("Agent activity")]);
  });

  it("has no Vault status or Overview cards and no quick bar", async () => {
    await setup({ maxConnections: 3, trialDays: 2 });
    await screen.findByText("Agent activity");
    for (const gone of ["Vault status", "Overview"]) expect(cardTitles()).not.toContain(gone);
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
    expect(cardTitles()).toEqual(["Needs attention", "Needs review", "Favorites", "Recently connected", "Agent activity"]);
    expect(within(card("Needs review")).getByText("2 articles to review")).toBeInTheDocument();
  });

  it("shows an open session once: under Open now, or under Recently connected when that is hidden", async () => {
    await setup();
    act(() => useOpenSessionsStore.setState({ sessions: [open("live", "s")] }));
    expect(cardTitles()).toEqual(["Needs attention", "Open now", "Favorites", "Agent activity"]);
    fireEvent.click(screen.getByRole("button", { name: "Customize" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Open now" }));
    expect(cardTitles()).toEqual(["Needs attention", "Favorites", "Recently connected", "Agent activity"]);
  });

  describe("arriving", () => {
    it("brings the sections in together once their facts are known, not one after the other as they load", async () => {
      let answer: (v: { items: []; logFound: boolean }) => void = () => {};
      api.aiActivity.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      await setup();
      expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument();
      expect(cardTitles()).toEqual([]);
      await act(async () => answer({ items: [], logFound: false }));
      expect(cardTitles()).toEqual(["Needs attention", "Favorites", "Recently connected"]);
    });

    it("does not wait longer than a moment for a fact that does not come", async () => {
      vi.useFakeTimers();
      api.aiActivity.mockReturnValue(new Promise(() => {}));
      await setup();
      await act(async () => vi.advanceTimersByTime(299));
      expect(cardTitles()).toEqual([]);
      await act(async () => vi.advanceTimersByTime(1));
      expect(cardTitles()).toContain("Favorites");
      vi.useRealTimers();
    });

    it("keeps every section in place when a list loads again, so nothing plays twice", async () => {
      await setup();
      const before = [...document.querySelectorAll(".animate-arrive")];
      expect(before.length).toBeGreaterThan(2);
      await act(async () => bumpHistoryVersion());
      expect([...document.querySelectorAll(".animate-arrive")]).toEqual(before);
    });

    const arriving = () => document.querySelectorAll("[data-cv-home] .animate-arrive").length;

    /** Home shown, then the person goes to another tab and comes back. */
    async function leaveAndReturn(view: Awaited<ReturnType<typeof setup>>) {
      view.rerender(<DashboardOverview active={false} />);
      await act(async () => undefined);
      view.rerender(<DashboardOverview active />);
      await act(async () => undefined);
    }

    it("plays once: not again on the return from another tab", async () => {
      const view = await setup();
      expect(arriving()).toBeGreaterThan(2);
      await leaveAndReturn(view);
      expect(cardTitles()).toContain("Favorites");
      expect(arriving()).toBe(0);
    });

    it("does not play again when the page is made anew", async () => {
      const view = await setup();
      view.unmount();
      await setup();
      expect(cardTitles()).toContain("Favorites");
      expect(arriving()).toBe(0);
    });

    it("plays the first time Home is shown, when the app started behind another tab", async () => {
      const view = await setup({ active: false });
      view.rerender(<DashboardOverview active />);
      await act(async () => undefined);
      expect(arriving()).toBeGreaterThan(2);
    });

    it("plays next time when the person left before anything had come in", async () => {
      let answer: (v: { items: []; logFound: boolean }) => void = () => {};
      api.aiActivity.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      const view = await setup();
      view.rerender(<DashboardOverview active={false} />);
      await act(async () => answer({ items: [], logFound: false }));
      view.rerender(<DashboardOverview active />);
      await act(async () => undefined);
      expect(arriving()).toBeGreaterThan(2);
    });

    it("plays again once a vault that was locked is opened again", async () => {
      const view = await setup();
      await leaveAndReturn(view);
      const open = useVaultStore.getState().openVaults;
      act(() => useVaultStore.setState({ openVaults: open.map((v) => ({ ...v, unlocked: false })) }));
      act(() => useVaultStore.setState({ openVaults: open }));
      await act(async () => undefined);
      expect(arriving()).toBeGreaterThan(2);
    });

    it("plays once for a second vault that opens, without starting over under the person's eyes", async () => {
      const view = await setup({ vaults: [WORK] });
      const first = [...document.querySelectorAll("[data-cv-home] .animate-arrive")];
      await act(async () => void seedHomeStores({ vaults: [WORK, LAB] }));
      expect(first.every((section) => section.classList.contains("animate-arrive"))).toBe(true);
      await leaveAndReturn(view);
      expect(arriving()).toBe(0);
    });

    it("reads what needs attention at once when the section is turned back on", async () => {
      await setup({ hidden: ["attention"] });
      expect(api.passwordAges).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Customize" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Needs attention" }));
      await act(async () => undefined);
      expect(screen.getByText("1 password older than 180 days")).toBeInTheDocument();
    });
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

  describe("with nothing to show in any section", () => {
    const FRESH = [entry({ id: "s", name: "web-01", entry_type: "ssh" })];
    const nothing = () => document.querySelector("[data-cv-home-nothing]");
    beforeEach(() => {
      api.historyRecent.mockResolvedValue([]);
      api.passwordAges.mockResolvedValue([]);
      api.aiActivity.mockResolvedValue({ items: [], logFound: false });
    });

    it("says so quietly under the title and offers the two ways on", async () => {
      await setup({ entries: FRESH });
      expect(screen.getByText("Nothing here yet")).toBeInTheDocument();
      expect(screen.getByText("Entries you open or star show up here.")).toBeInTheDocument();
      expect(nothing()!.querySelector(".bg-btn-primary")).toBeNull();
      const heard: string[] = [];
      const events = { "New entry": "conduit:new-entry", "Quick Connect": "conduit:quick-connect" };
      for (const [button, event] of Object.entries(events)) {
        document.addEventListener(event, () => heard.push(event), { once: true });
        fireEvent.click(screen.getByRole("button", { name: button }));
      }
      expect(heard).toEqual(Object.values(events));
    });

    it("leaves as soon as one section has something, and comes back when that is hidden", async () => {
      await setup({ entries: FRESH });
      act(() => useOpenSessionsStore.setState({ sessions: [open("live", "s")] }));
      expect(nothing()).toBeNull();
      act(() => useOpenSessionsStore.setState({ sessions: [] }));
      act(() => useEntryStore.setState({ entries: [{ ...FRESH[0], is_favorite: true }] } as never));
      expect(nothing()).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Customize" }));
      fireEvent.click(screen.getByRole("checkbox", { name: "Favorites" }));
      expect(nothing()).not.toBeNull();
    });

    it("waits for the facts, also past the moment the sections wait", async () => {
      vi.useFakeTimers();
      let answer: (v: []) => void = () => {};
      api.historyRecent.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      await setup({ entries: FRESH });
      await act(async () => vi.advanceTimersByTime(1000));
      expect(nothing()).toBeNull();
      await act(async () => answer([]));
      expect(nothing()).not.toBeNull();
      vi.useRealTimers();
    });

    it("is not there when every section is hidden, which has words of its own", async () => {
      await setup({ entries: FRESH, hidden: [...HOME_SECTION_IDS] });
      expect(nothing()).toBeNull();
    });
  });

  it("loads nothing for the welcome, however long it stands there", async () => {
    vi.useFakeTimers();
    for (const call of [api.aiActivity, api.historyRecent, api.passwordAges]) call.mockClear();
    await setup({ vaults: [{ ...WORK, unlocked: false }] });
    await act(async () => vi.advanceTimersByTime(95_000));
    for (const call of [api.aiActivity, api.historyRecent, api.passwordAges]) expect(call).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("waits again for the first facts of a vault that opens after all were locked, and reads its history again", async () => {
    await setup();
    expect(cardTitles()).toContain("Recently connected");
    const unlocked = (on: boolean) => act(async () => useVaultStore.setState((s) => ({ openVaults: s.openVaults.map((v) => ({ ...v, unlocked: on })) })));
    await unlocked(false);
    expect(document.querySelector("[data-cv-home-empty]")).not.toBeNull();
    let answer: (v: never[]) => void = () => {};
    api.historyRecent.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await unlocked(true);
    expect(cardTitles()).toEqual([]);
    await act(async () => answer([{ entryId: "s", protocol: "ssh", lastStartedAt: minutesAgo(5), lastEndedAt: null, lastDurationMs: null, lastOutcome: "closed", count: 3 }] as never[]));
    expect(cardTitles()).toContain("Recently connected");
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
