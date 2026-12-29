import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import RecentConnectionsCard from "../RecentConnectionsCard";
import { dashboardApi } from "../../../../lib/dashboardApi";
import { openDashboardForEntry } from "../../../../lib/openDashboard";
import { useSessionStore } from "../../../../stores/sessionStore";
import { useOpenSessionsStore, type OpenSession } from "../../../../stores/openSessionsStore";
import { resetPanelSettings, setAddressOnRight } from "../../../vault-panel/panelSettings";
import { toast } from "../../../common/Toast";
import type { RecentConnection } from "../../../../types/dashboard";
import { entry, minutesAgo, rowParts } from "../../__tests__/fixtures";
import { seedHomeStores } from "./homeTestStores";
import { bumpHistoryVersion, mergeRecent, type VaultRecentConnection } from "../homeFeeds";
import { useVaultStore } from "../../../../stores/vaultStore";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});
vi.mock("../../../../lib/dashboardApi", () => ({ dashboardApi: { historyRecent: vi.fn() } }));
vi.mock("../../../../lib/openDashboard", () => ({ openDashboardForEntry: vi.fn(), openFolderView: vi.fn() }));
vi.mock("../../../common/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
const copyEntryPassword = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../../../lib/entryLogin", () => ({ copyEntryPassword }));

const recent = vi.mocked(dashboardApi.historyRecent);

function row(entryId: string, lastOutcome: RecentConnection["lastOutcome"], minutes: number): RecentConnection {
  return { entryId, protocol: "ssh", lastStartedAt: minutesAgo(minutes), lastEndedAt: null, lastDurationMs: null, lastOutcome, count: 1 };
}

const ENTRIES = [
  entry({ id: "s1", name: "web-01", entry_type: "ssh" }),
  entry({ id: "r1", name: "DC01", entry_type: "rdp" }),
  entry({ id: "w1", name: "Intranet", entry_type: "web" }),
];

const OPEN_WEB_01: OpenSession = {
  sessionId: "live", name: "web-01", connectionType: "ssh", vault: { kind: "personal", vaultId: "L1" }, entryId: "s1", openedBy: { kind: "manual" }, takenOver: false,
};

function setup(rows: RecentConnection[], locked: string[] = []) {
  recent.mockResolvedValue(rows);
  const actions = seedHomeStores({ entries: ENTRIES, locked });
  const view = render(<RecentConnectionsCard />);
  return { actions, ...view };
}

const card = () => screen.getByRole("heading", { level: 3, name: "Recently connected" }).closest("section") as HTMLElement;
const rowButtons = () => within(card()).getAllByRole("button").filter((b) => !b.hasAttribute("aria-label"));

beforeEach(() => {
  recent.mockReset();
  vi.mocked(openDashboardForEntry).mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
  useOpenSessionsStore.setState({ sessions: [] });
  resetPanelSettings();
});

afterEach(() => vi.useRealTimers());

describe("RecentConnectionsCard", () => {
  it("lists entries that still exist, with their state and a time on the right", async () => {
    recent.mockResolvedValue([row("s1", "open", 1), row("gone", "closed", 2), row("r1", "closed", 125), row("w1", "failed", 60 * 26)]);
    seedHomeStores({ entries: ENTRIES });
    useOpenSessionsStore.setState({ sessions: [OPEN_WEB_01] });
    render(<RecentConnectionsCard openNowShown={false} />);
    await screen.findByText("Recently connected");
    expect(recent).toHaveBeenCalledWith({ limit: 50 }, "L1");
    expect(rowButtons().map(rowParts)).toEqual([
      { label: "web-01", meta: "Now" },
      { label: "DC01", meta: "2h ago" },
      { label: "Intranet", meta: "Yesterday" },
    ]);
    const states = rowButtons().map((b) => b.querySelector("[data-cv-state]")?.getAttribute("data-cv-state") ?? null);
    expect(states).toEqual(["connected", null, "disconnected"]);
    expect(rowButtons()[2].querySelector("[data-cv-state]")).toHaveAttribute("title", "Last connection failed");
  });

  it("leaves out what Open now shows, and fills the card with older ones", async () => {
    recent.mockResolvedValue([row("s1", "open", 1), row("r1", "closed", 125)]);
    seedHomeStores({ entries: ENTRIES });
    useOpenSessionsStore.setState({ sessions: [OPEN_WEB_01] });
    render(<RecentConnectionsCard />);
    await screen.findByText("Recently connected");
    expect(rowButtons().map(rowParts)).toEqual([{ label: "DC01", meta: "2h ago" }]);
  });

  it("shows addresses only to a person who has not hidden them in the vault panel", async () => {
    recent.mockResolvedValue([row("a1", "closed", 5)]);
    seedHomeStores({ entries: [entry({ id: "a1", name: "api-01", entry_type: "ssh", host: "10.0.10.12" })] });
    render(<RecentConnectionsCard />);
    await screen.findByText("api-01");
    expect(screen.queryByText("10.0.10.12")).toBeNull();
    act(() => setAddressOnRight(true));
    expect(screen.getByText("10.0.10.12")).toBeInTheDocument();
    act(() => setAddressOnRight(false));
    expect(screen.queryByText("10.0.10.12")).toBeNull();
  });

  it("puts a dot between the address and the vault when several vaults are open", async () => {
    setAddressOnRight(true);
    recent.mockResolvedValueOnce([row("a1", "closed", 5)]).mockResolvedValue([]);
    seedHomeStores({ vaults: [
      { id: "L1", name: "Work", entries: [entry({ id: "a1", name: "api-01", entry_type: "ssh", host: "10.0.10.12" })] },
      { id: "L2", name: "Lab", entries: [] },
    ] });
    render(<RecentConnectionsCard />);
    await screen.findByText("api-01");
    expect(rowButtons()[0]).toHaveTextContent("api-0110.0.10.12 · Work5m ago");
    expect(rowParts(rowButtons()[0])).toEqual({ label: "api-01", meta: "5m ago", vault: "Work" });
  });

  it("cuts the vault's name before the address, and says a cut one whole in its tooltip", async () => {
    setAddressOnRight(true);
    recent.mockResolvedValueOnce([row("a1", "closed", 5)]).mockResolvedValue([]);
    seedHomeStores({ vaults: [
      { id: "L1", name: "Work", entries: [entry({ id: "a1", name: "api-01", entry_type: "ssh", host: "api-01.acme.example" })] },
      { id: "L2", name: "Lab", entries: [] },
    ] });
    render(<RecentConnectionsCard />);
    const address = await screen.findByText("api-01.acme.example");
    const vault = document.querySelector<HTMLElement>("[data-home-vault]")!;
    expect(address).toHaveClass("max-w-full", "truncate");
    expect(vault.parentElement).toHaveClass("basis-14", "max-w-max", "min-w-0");
    expect(address.parentElement).toHaveClass("flex-wrap", "overflow-hidden", "h-lh");
    vi.spyOn(vault, "scrollWidth", "get").mockReturnValue(400);
    fireEvent.pointerEnter(vault);
    expect(vault).toHaveAttribute("title", "Work");
  });

  it("opens the entry on click and its info tab from View info", async () => {
    const { actions } = setup([row("s1", "closed", 5)]);
    await screen.findByText("web-01");
    fireEvent.click(rowButtons()[0]);
    await waitFor(() => expect(actions.openEntry).toHaveBeenCalledWith("s1", "L1"));
    fireEvent.click(screen.getByRole("button", { name: "View info" }));
    await waitFor(() => expect(openDashboardForEntry).toHaveBeenCalledWith("s1"));
  });

  it("has the main process copy the password, and never resolves the login in the window", async () => {
    const { actions } = setup([row("s1", "closed", 5)]);
    await screen.findByText("web-01");

    fireEvent.click(screen.getByRole("button", { name: "Copy password" }));

    await waitFor(() => expect(copyEntryPassword).toHaveBeenCalledWith("s1", "L1"));
    expect(actions.resolveCredential).not.toHaveBeenCalled();
  });

  it("hides when there is nothing to show or the load fails, without a toast", async () => {
    const { container, unmount } = setup([row("gone", "closed", 5)]);
    await waitFor(() => expect(recent).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    unmount();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    recent.mockRejectedValue(new Error("nope"));
    seedHomeStores({ entries: ENTRIES });
    const second = render(<RecentConnectionsCard />);
    await waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining("connection_history_recent"), expect.anything()));
    expect(second.container).toBeEmptyDOMElement();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("reloads 750 ms after the session ids change and after Clear connection history", async () => {
    vi.useFakeTimers();
    setup([row("s1", "closed", 5)]);
    await act(async () => undefined);
    expect(recent).toHaveBeenCalledTimes(1);
    act(() => useSessionStore.setState({ sessions: [{ id: "x", type: "ssh", title: "web-01", status: "connecting", entryId: "s1" }] }));
    await act(async () => vi.advanceTimersByTime(700));
    expect(recent).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTime(100));
    expect(recent).toHaveBeenCalledTimes(2);
    act(() => useSessionStore.setState({ sessions: [{ id: "x", type: "ssh", title: "web-01", status: "connected", entryId: "s1" }] }));
    await act(async () => vi.advanceTimersByTime(1000));
    expect(recent).toHaveBeenCalledTimes(2);
    act(() => bumpHistoryVersion());
    await act(async () => undefined);
    expect(recent).toHaveBeenCalledTimes(3);
  });

  it("hides Copy password for an entry the plan locks and keeps View info", async () => {
    setup([row("s1", "closed", 5), row("r1", "closed", 9)], ["s1"]);
    await screen.findByText("web-01");
    expect(screen.getAllByRole("button", { name: "Copy password" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "View info" })).toHaveLength(2);
    const lockedRow = rowButtons()[0].parentElement as HTMLElement;
    expect(within(lockedRow).queryByRole("button", { name: "Copy password" })).toBeNull();
  });

  it("lays the row actions over the meta", async () => {
    setup([row("s1", "closed", 5)]);
    await screen.findByText("web-01");
    const slot = screen.getByRole("button", { name: "View info" }).parentElement as HTMLElement;
    expect(slot.className.split(" ")).toContain("absolute");
  });

  it("shares one load between Home views and loads nothing while inactive", async () => {
    recent.mockResolvedValue([row("s1", "closed", 5)]);
    seedHomeStores({ entries: ENTRIES });
    const hidden = render(<RecentConnectionsCard active={false} />);
    await act(async () => undefined);
    expect(recent).not.toHaveBeenCalled();
    render(<RecentConnectionsCard />);
    render(<RecentConnectionsCard />);
    await act(async () => undefined);
    expect(recent).toHaveBeenCalledTimes(1);
    expect(within(hidden.container).getByText("web-01")).toBeInTheDocument();
  });

  it("loads again after the vault locks and unlocks", async () => {
    setup([row("s1", "closed", 5)]);
    await screen.findByText("web-01");
    expect(recent).toHaveBeenCalledTimes(1);
    const open = useVaultStore.getState().openVaults;
    act(() => useVaultStore.setState({ isUnlocked: false, openVaults: open.map((v) => ({ ...v, unlocked: false })) }));
    await act(async () => undefined);
    expect(screen.queryByText("web-01")).toBeNull();
    act(() => useVaultStore.setState({ isUnlocked: true, openVaults: open }));
    await act(async () => undefined);
    expect(recent).toHaveBeenCalledTimes(2);
  });
});

describe("RecentConnectionsCard over several vaults", () => {
  const WORK_ENTRIES = [entry({ id: "s1", name: "web-01", entry_type: "ssh" })];
  const LAB_ENTRIES = [entry({ id: "r9", name: "lab-dc", entry_type: "rdp" }), entry({ id: "s1", name: "same-id-in-lab", entry_type: "ssh" })];

  function setupTwo(byVault: Record<string, RecentConnection[]>) {
    recent.mockImplementation(async (_request, vaultId) => byVault[vaultId as string] ?? []);
    const actions = seedHomeStores({
      vaults: [
        { id: "L1", name: "Work", entries: WORK_ENTRIES },
        { id: "L2", name: "Lab", entries: LAB_ENTRIES },
      ],
    });
    const activateVault = vi.fn(async (id: string) => {
      useVaultStore.setState({ activeVaultId: id });
    });
    useVaultStore.setState({ activateVault } as never);
    return { actions, activateVault, ...render(<RecentConnectionsCard />) };
  }

  it("asks every open vault for its history by its own id", async () => {
    setupTwo({ L1: [row("s1", "closed", 5)], L2: [row("r9", "closed", 3)] });
    await screen.findByText("lab-dc");
    expect(recent.mock.calls.map(([, vaultId]) => vaultId).sort()).toEqual(["L1", "L2"]);
  });

  it("merges the vaults newest first and names each row's vault", async () => {
    setupTwo({ L1: [row("s1", "closed", 5)], L2: [row("r9", "closed", 3)] });
    await screen.findByText("lab-dc");
    expect(rowButtons().map(rowParts)).toEqual([
      { label: "lab-dc", meta: "3m ago", vault: "Lab" },
      { label: "web-01", meta: "5m ago", vault: "Work" },
    ]);
  });

  it("names no vault when only one is open", async () => {
    setup([row("s1", "closed", 5)]);
    await screen.findByText("web-01");
    expect(rowButtons().map(rowParts)).toEqual([{ label: "web-01", meta: "5m ago" }]);
  });

  it("resolves a row's entry in its own vault, though another vault has the same entry id", async () => {
    setupTwo({ L2: [row("s1", "closed", 3)] });
    await screen.findByText("same-id-in-lab");
    expect(screen.queryByText("web-01")).toBeNull();
  });

  it("brings a row's vault to front before it opens the entry there", async () => {
    const { actions, activateVault } = setupTwo({ L2: [row("r9", "closed", 3)] });
    await screen.findByText("lab-dc");
    fireEvent.click(rowButtons()[0]);
    await waitFor(() => expect(actions.openEntry).toHaveBeenCalledWith("r9", "L2"));
    expect(activateVault).toHaveBeenCalledWith("L2");
    expect(activateVault.mock.invocationCallOrder[0]).toBeLessThan(actions.openEntry.mock.invocationCallOrder[0]);
  });

  it("does not switch vaults to open a row of the vault already in front", async () => {
    const { actions, activateVault } = setupTwo({ L1: [row("s1", "closed", 3)] });
    await screen.findByText("web-01");
    fireEvent.click(rowButtons()[0]);
    await waitFor(() => expect(actions.openEntry).toHaveBeenCalledWith("s1", "L1"));
    expect(activateVault).not.toHaveBeenCalled();
  });

  it("copies the password from the row's own vault", async () => {
    setupTwo({ L2: [row("r9", "closed", 3)] });
    await screen.findByText("lab-dc");
    fireEvent.click(screen.getByRole("button", { name: "Copy password" }));
    await waitFor(() => expect(copyEntryPassword).toHaveBeenCalledWith("r9", "L2"));
  });

  it("opens the info tab of a row in another vault after bringing it to front", async () => {
    const { activateVault } = setupTwo({ L2: [row("r9", "closed", 3)] });
    await screen.findByText("lab-dc");
    fireEvent.click(screen.getByRole("button", { name: "View info" }));
    await waitFor(() => expect(openDashboardForEntry).toHaveBeenCalledWith("r9"));
    expect(activateVault).toHaveBeenCalledWith("L2");
  });

  it("still shows the other vault's rows when one vault has no history", async () => {
    setupTwo({ L1: [], L2: [row("r9", "closed", 3)] });
    await screen.findByText("lab-dc");
    expect(rowButtons()).toHaveLength(1);
  });
});

describe("mergeRecent", () => {
  const at = (vaultId: string, entryId: string, minutes: number): VaultRecentConnection => ({ ...row(entryId, "closed", minutes), vaultId });

  it("orders every vault's rows newest first", () => {
    const merged = mergeRecent([[at("A", "a1", 30), at("A", "a2", 10)], [at("B", "b1", 20), at("B", "b2", 5)]], 10);
    expect(merged.map((r) => `${r.vaultId}:${r.entryId}`)).toEqual(["B:b2", "A:a2", "B:b1", "A:a1"]);
  });

  it("cuts to the limit after merging, so the newest rows win whichever vault they are in", () => {
    const merged = mergeRecent([[at("A", "a1", 1), at("A", "a2", 2), at("A", "a3", 3)], [at("B", "b1", 4), at("B", "b2", 5)]], 3);
    expect(merged.map((r) => r.entryId)).toEqual(["a1", "a2", "a3"]);
  });

  it("is empty with no vaults", () => {
    expect(mergeRecent([], 8)).toEqual([]);
    expect(mergeRecent([[], []], 8)).toEqual([]);
  });
});
