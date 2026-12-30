import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import AttentionCard from "../AttentionCard";
import { dashboardApi } from "../../../../lib/dashboardApi";
import { openDashboardForEntry } from "../../../../lib/openDashboard";
import { useEntryStore } from "../../../../stores/entryStore";
import { useSyncStore } from "../../../../stores/syncStore";
import { useTierStore } from "../../../../stores/tierStore";
import { useVaultStore } from "../../../../stores/vaultStore";
import { DEFAULT_HOME_SETTINGS, type HomeSettings, type PasswordAgeItem } from "../../../../types/dashboard";
import { entry, minutesAgo, rowParts } from "../../__tests__/fixtures";
import { toast } from "../../../common/Toast";
import { useAttention } from "../useAttention";
import { seedHomeStores } from "./homeTestStores";

const invoke = vi.hoisted(() => {
  const fn = vi.fn(async (_channel: string, _args?: unknown): Promise<unknown> => null);
  Object.assign(globalThis, { electron: { invoke: fn, on: () => () => undefined } });
  return fn;
});
vi.mock("../../../../lib/dashboardApi", () => ({ dashboardApi: { passwordAges: vi.fn() } }));
vi.mock("../../../common/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("../../../../lib/openDashboard", () => ({ openDashboardForEntry: vi.fn(), openFolderView: vi.fn() }));

const ages = vi.mocked(dashboardApi.passwordAges);
const DAY_MINUTES = 60 * 24;

function Card({ settings }: { settings: HomeSettings }) {
  return <AttentionCard attention={useAttention(settings)} />;
}

const ENTRIES = Array.from({ length: 12 }, (_, i) => entry({ id: `e${i}`, name: `server-${String(i).padStart(2, "0")}`, entry_type: "ssh" }));
const OLD: PasswordAgeItem[] = ENTRIES.map((e, i) => ({ entryId: e.id, setAt: minutesAgo((200 + i * 30) * DAY_MINUTES), source: "created" }));

function setup(settings: HomeSettings = DEFAULT_HOME_SETTINGS, items: PasswordAgeItem[] = OLD) {
  ages.mockResolvedValue(items);
  seedHomeStores({ entries: ENTRIES });
  return render(<Card settings={settings} />);
}

beforeEach(() => {
  ages.mockReset();
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  vi.mocked(openDashboardForEntry).mockReset();
  vi.mocked(toast.error).mockReset();
});

afterEach(() => vi.useRealTimers());

describe("AttentionCard", () => {
  it("shows the password item and toggles its list, oldest first, capped at ten", async () => {
    setup();
    const title = await screen.findByText("12 passwords older than 180 days");
    const item = title.closest("[data-attention]") as HTMLElement;
    expect(ages).toHaveBeenCalledWith("L1");
    // The page's title says which vault it is while one is open.
    expect(item.querySelector("[data-attention-vault]")).toBeNull();
    expect(within(item).getByText("Change old passwords to keep your accounts safe.")).toBeInTheDocument();
    expect(item.querySelector("svg.text-warning")).not.toBeNull();
    fireEvent.click(within(item).getByRole("button", { name: "Show entries" }));
    const rows = within(item).getAllByRole("button").filter((b) => b.textContent !== "Hide entries");
    expect(rows).toHaveLength(10);
    expect(rowParts(rows[0])).toEqual({ label: "server-11", meta: "1 year old" });
    expect(rowParts(rows[9])).toEqual({ label: "server-02", meta: "8 months old" });
    expect(within(item).getByText("And 2 more")).toBeInTheDocument();
    fireEvent.click(rows[0]);
    await waitFor(() => expect(openDashboardForEntry).toHaveBeenCalledWith("e11"));
    fireEvent.click(within(item).getByRole("button", { name: "Hide entries" }));
    expect(within(item).queryByText("server-11")).toBeNull();
  });

  it("does not load password ages when the warning is off", async () => {
    const { container } = setup({ ...DEFAULT_HOME_SETTINGS, passwordAgeDays: null });
    await act(async () => undefined);
    expect(ages).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it("reloads password ages 1 s after the entries change", async () => {
    vi.useFakeTimers();
    setup();
    await act(async () => undefined);
    expect(ages).toHaveBeenCalledTimes(1);
    act(() => useEntryStore.setState({ entries: [...ENTRIES, entry({ id: "extra", name: "extra", entry_type: "ssh" })] }));
    await act(async () => vi.advanceTimersByTime(900));
    expect(ages).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTime(100));
    expect(ages).toHaveBeenCalledTimes(2);
  });

  it("hides on a load error without a toast", async () => {
    ages.mockRejectedValue(new Error("locked"));
    seedHomeStores({ entries: ENTRIES });
    const { container } = render(<Card settings={DEFAULT_HOME_SETTINGS} />);
    await waitFor(() => expect(ages).toHaveBeenCalled());
    await act(async () => undefined);
    expect(container).toBeEmptyDOMElement();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("runs each action: review, settings tabs and plans", async () => {
    setup(DEFAULT_HOME_SETTINGS, []);
    const openView = vi.fn();
    act(() => {
      useSyncStore.setState({
        state: { killSwitch: false, softLocked: false, vault: { lineageId: "L1" }, status: { kind: "error", conflictCount: 2 } },
        openView,
      } as never);
      useVaultStore.setState({ localBackupState: { enabled: true, status: "error", error: "Disk full", lastBackedUpAt: null } } as never);
      useTierStore.setState({ maxConnections: 2, isTrialing: true, trialDaysRemaining: 1 } as never);
    });
    const titles = (await screen.findAllByText(/./, { selector: "[data-attention] p.text-ink" })).map((p) => p.textContent);
    expect(titles).toEqual([
      "Sync has a problem",
      "Local backup failed",
      "Your Pro trial ends tomorrow",
      "2 changes to review",
      "All 2 connections on your plan are in use",
    ]);
    expect(screen.getByText("Sync has a problem").closest("[data-attention]")!.querySelector("svg.text-danger")).not.toBeNull();

    const tabs: unknown[] = [];
    const onSettings = (e: Event) => tabs.push((e as CustomEvent).detail);
    document.addEventListener("conduit:settings", onSettings);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Sync settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Backup settings" }));
    for (const button of screen.getAllByRole("button", { name: "See plans" })) fireEvent.click(button);
    document.removeEventListener("conduit:settings", onSettings);
    expect(openView).toHaveBeenCalledWith({ kind: "review", row: null });
    expect(tabs).toEqual([{ tab: "sync", vaultId: "L1" }, { tab: "backup", vaultId: "L1" }]);
    expect(invoke.mock.calls.filter(([channel]) => channel === "auth_open_pricing")).toHaveLength(2);
  });

  it("puts every item in an amber row, and keeps a red mark on the ones that failed", async () => {
    setup(DEFAULT_HOME_SETTINGS, []);
    act(() => {
      useSyncStore.setState({
        state: { killSwitch: false, softLocked: false, vault: { lineageId: "L1" }, status: { kind: "error", conflictCount: 2 } },
      } as never);
      useVaultStore.setState({ localBackupState: { enabled: true, status: "error", error: "Disk full", lastBackedUpAt: null } } as never);
      useTierStore.setState({ isTrialing: true, trialDaysRemaining: 6 } as never);
    });
    await screen.findByText("Local backup failed");
    const rows = [...document.querySelectorAll<HTMLElement>("[data-attention]")];
    expect(rows.map((r) => r.getAttribute("data-attention"))).toEqual(["sync-error", "local-backup-failed", "sync-review", "trial-ending"]);
    for (const row of rows) {
      expect(row).toHaveClass("bg-waiting", "border-waiting-line");
      expect(row).not.toHaveClass("bg-danger-bg");
    }
    expect(rows.map((r) => r.querySelector("svg.text-danger") !== null)).toEqual([true, true, false, false]);
    expect(rows.map((r) => r.querySelectorAll("svg").length)).toEqual([1, 1, 1, 1]);
    expect(within(rows[1]).getByText("Disk full")).toBeInTheDocument();
  });

  it("hides when nothing needs attention", async () => {
    const { container } = setup(DEFAULT_HOME_SETTINGS, []);
    await act(async () => undefined);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("AttentionCard over several vaults", () => {
  const staleLocal = { enabled: true, status: "backed-up", lastBackedUpAt: minutesAgo(10 * DAY_MINUTES), error: null, backupPath: "/b", retentionDays: 7 };

  function setupTwo(replies: Record<string, (args: { vaultId?: string }) => unknown>, ageRows: Record<string, PasswordAgeItem[]> = {}) {
    ages.mockImplementation(async (vaultId) => ageRows[vaultId as string] ?? []);
    invoke.mockImplementation(async (channel: string, args?: unknown) => replies[channel]?.((args ?? {}) as { vaultId?: string }) ?? null);
    seedHomeStores({
      vaults: [
        { id: "L1", name: "Work", entries: [entry({ id: "w1", name: "work-01", entry_type: "ssh" })] },
        { id: "L2", name: "Lab", entries: [entry({ id: "l1", name: "lab-01", entry_type: "ssh" })] },
      ],
    });
    return render(<Card settings={DEFAULT_HOME_SETTINGS} />);
  }

  const vaultNames = () => [...document.querySelectorAll("[data-attention-vault]")].map((n) => n.textContent);

  it("names a stale local backup of the vault that is not in front, read with that vault's id", async () => {
    setupTwo({ local_backup_get_state: ({ vaultId }) => (vaultId === "L2" ? staleLocal : null) });
    const title = await screen.findByText("No local backup in 10 days");
    expect(title.closest("[data-attention]")!.querySelector("[data-attention-vault]")).toHaveTextContent("Lab:");
    expect(vaultNames()).toEqual(["Lab: "]);
    expect(invoke).toHaveBeenCalledWith("local_backup_get_state", { vaultId: "L1" });
    expect(invoke).toHaveBeenCalledWith("local_backup_get_state", { vaultId: "L2" });
    expect(invoke).toHaveBeenCalledWith("cloud_sync_get_state", { vaultId: "L2" });
  });

  it("opens the Backup settings of that vault from its item", async () => {
    setupTwo({ local_backup_get_state: ({ vaultId }) => (vaultId === "L2" ? staleLocal : null) });
    await screen.findByText("No local backup in 10 days");
    const seen: unknown[] = [];
    const onSettings = (e: Event) => seen.push((e as CustomEvent).detail);
    document.addEventListener("conduit:settings", onSettings);
    fireEvent.click(screen.getByRole("button", { name: "Open Backup settings" }));
    document.removeEventListener("conduit:settings", onSettings);
    expect(seen).toEqual([{ tab: "backup", vaultId: "L2" }]);
  });

  it("reads each vault's password ages by its own id and names the vault of each count", async () => {
    const old = (entryId: string) => [{ entryId, setAt: minutesAgo(400 * DAY_MINUTES), source: "created" as const }];
    setupTwo({}, { L1: old("w1"), L2: old("l1") });
    await screen.findAllByText("1 password older than 180 days");
    expect(ages).toHaveBeenCalledWith("L1");
    expect(ages).toHaveBeenCalledWith("L2");
    expect(vaultNames()).toEqual(["Work: ", "Lab: "]);
  });

  it("uses the live backup state for the vault in front, not a read of its own", async () => {
    setupTwo({ local_backup_get_state: () => null });
    act(() => useVaultStore.setState({ localBackupState: { ...staleLocal, status: "error", error: "Disk full" } } as never));
    await screen.findByText("Local backup failed");
    expect(vaultNames()).toEqual(["Work: "]);
  });

  it("shows sync items only for the vault the sync screens follow", async () => {
    setupTwo({});
    act(() => useSyncStore.setState({ state: { killSwitch: false, softLocked: false, vault: { lineageId: "L2" }, status: { kind: "error", conflictCount: 0 } } } as never));
    await screen.findByText("Sync has a problem");
    expect(vaultNames()).toEqual(["Lab: "]);
  });

  it("keeps account items without a vault name", async () => {
    setupTwo({});
    act(() => useTierStore.setState({ isTrialing: true, trialDaysRemaining: 2 } as never));
    await screen.findByText("Your Pro trial ends in 2 days");
    expect(vaultNames()).toEqual([]);
  });
});
