import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import AiActivityCard from "../AiActivityCard";
import { dashboardApi } from "../../../../lib/dashboardApi";
import { openDashboardForEntry } from "../../../../lib/openDashboard";
import type { AiActivityItem } from "../../../../types/dashboard";
import { entry, minutesAgo } from "../../__tests__/fixtures";
import { useVaultStore } from "../../../../stores/vaultStore";
import { useSessionStore } from "../../../../stores/sessionStore";
import { seedHomeStores, type SeededVault } from "./homeTestStores";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});
vi.mock("../../../../lib/dashboardApi", () => ({ dashboardApi: { aiActivity: vi.fn() } }));
vi.mock("../../../../lib/openDashboard", () => ({ openDashboardForEntry: vi.fn(), openFolderView: vi.fn() }));

const activity = vi.mocked(dashboardApi.aiActivity);

function item(o: Partial<AiActivityItem>): AiActivityItem {
  return { at: minutesAgo(2), tool: "terminal_execute", outcome: "success", durationMs: 10, entryId: null, sessionId: null, ...o };
}

const ITEMS = [
  item({ tool: "terminal_execute", entryId: "e1" }),
  item({ tool: "website_screenshot", sessionId: "s1", outcome: "error", at: minutesAgo(9) }),
  item({ tool: "entry_list", outcome: "rate_limited" }),
  item({ tool: "credential_read", outcome: "access_denied", entryId: "gone" }),
];

function setup(items = ITEMS, logFound = true) {
  activity.mockResolvedValue({ items, logFound });
  seedHomeStores({
    entries: [entry({ id: "e1", name: "web-01", entry_type: "ssh" })],
    sessions: [{ id: "s1", type: "web", title: "Intranet", status: "connected" }],
  });
  return render(<AiActivityCard />);
}

/** Each line as its words, then how it ended and when. */
const lines = () =>
  screen.getAllByRole("listitem").map((li) => {
    const meta = li.querySelector(".flex.text-meta.text-ink-muted") as HTMLElement;
    const words = (li.textContent ?? "").slice(0, -(meta.textContent ?? "").length);
    return `${words} | ${[...meta.childNodes].map((n) => n.textContent).join(" ")}`;
  });

beforeEach(() => {
  activity.mockReset();
  vi.mocked(openDashboardForEntry).mockReset();
});

afterEach(() => vi.useRealTimers());

describe("AiActivityCard", () => {
  it("titles the section Agent activity and words rows as the Agent activity view does, time on the right", async () => {
    setup();
    await screen.findByText("Agent activity");
    expect(activity).toHaveBeenCalledWith({ limit: 6 }, "L1");
    expect(screen.getByText("Agent activity")).toHaveAttribute("title", "Tool calls agents made on this device");
    expect(screen.queryByText("AI activity")).toBeNull();
    expect(lines()).toEqual([
      "Ran a command web-01 | 2m ago",
      "Looked at a website Intranet | Failed 9m ago",
      "Listed entries | Rate limited 2m ago",
      "Read a credential | Denied 2m ago",
    ]);
    expect(screen.getByText("Failed")).toHaveClass("text-danger");
    expect(screen.getByText("Rate limited")).toHaveClass("text-warning");
    // The person said no: the same amber as on the Agent activity page, and not the red of an error.
    expect(screen.getByText("Denied")).toHaveClass("text-warning");
  });

  it("opens entry info only for rows whose entry exists", async () => {
    setup();
    await screen.findByText("Agent activity");
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Ran a command/ }));
    await waitFor(() => expect(openDashboardForEntry).toHaveBeenCalledWith("e1"));
  });

  it("hides without an audit log, without items, or on error", async () => {
    const a = setup(ITEMS, false);
    await waitFor(() => expect(activity).toHaveBeenCalled());
    expect(a.container).toBeEmptyDOMElement();
    a.unmount();
    const b = setup([], true);
    await act(async () => undefined);
    expect(b.container).toBeEmptyDOMElement();
    b.unmount();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    activity.mockRejectedValue(new Error("read failed"));
    const c = render(<AiActivityCard />);
    await waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining("ai_activity_recent"), expect.anything()));
    expect(c.container).toBeEmptyDOMElement();
    warn.mockRestore();
  });

  it("polls every 30 s while the window is visible", async () => {
    vi.useFakeTimers();
    let visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility as DocumentVisibilityState);
    const { unmount } = setup();
    await act(async () => undefined);
    expect(activity).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(activity).toHaveBeenCalledTimes(2);
    visibility = "hidden";
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(activity).toHaveBeenCalledTimes(2);
    visibility = "visible";
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(activity).toHaveBeenCalledTimes(3);
    unmount();
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(activity).toHaveBeenCalledTimes(3);
  });

  it("shares one poller between Home views and stops when none is the active tab", async () => {
    vi.useFakeTimers();
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => "visible");
    const first = setup();
    const second = render(<AiActivityCard />);
    const behind = render(<AiActivityCard active={false} />);
    await act(async () => undefined);
    expect(activity).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(activity).toHaveBeenCalledTimes(2);
    expect(behind.container).not.toBeEmptyDOMElement();
    first.unmount();
    second.unmount();
    await act(async () => vi.advanceTimersByTime(90_000));
    expect(activity).toHaveBeenCalledTimes(2);
    behind.rerender(<AiActivityCard active />);
    await act(async () => undefined);
    expect(activity).toHaveBeenCalledTimes(3);
    behind.unmount();
  });
});

describe("AiActivityCard over several vaults", () => {
  const TWO: SeededVault[] = [
    { id: "L1", name: "Work", entries: [entry({ id: "e1", name: "web-01", entry_type: "ssh" })] },
    { id: "L2", name: "Lab", entries: [entry({ id: "e2", name: "lab-dc", entry_type: "rdp" })] },
  ];

  function setupTwo(items: AiActivityItem[], vaults: SeededVault[] = TWO) {
    activity.mockResolvedValue({ items, logFound: true });
    seedHomeStores({ vaults });
    const activateVault = vi.fn(async (id: string) => {
      useVaultStore.setState({ activeVaultId: id });
    });
    useVaultStore.setState({ activateVault } as never);
    return { activateVault, ...render(<AiActivityCard />) };
  }

  it("names the vault of each row whose entry it finds, in whichever vault it is", async () => {
    setupTwo([item({ tool: "terminal_execute", entryId: "e1" }), item({ tool: "rdp_screenshot", entryId: "e2" }), item({ tool: "entry_list" })]);
    await screen.findByText("Agent activity");
    expect(lines()).toEqual(["Ran a command web-01 Work | 2m ago", "Looked at a remote desktop lab-dc Lab | 2m ago", "Listed entries | 2m ago"]);
  });

  it("does not name a session whose vault is locked, though its tab is still there", async () => {
    setupTwo([item({ tool: "terminal_execute", sessionId: "s1" })]);
    act(() => useSessionStore.setState({ sessions: [{ id: "s1", type: "ssh", title: "secret-host", status: "disconnected", entryId: "x", vaultId: "gone" }] }));
    await screen.findByText("Agent activity");
    expect(lines()).toEqual(["Ran a command | 2m ago"]);
    act(() => useSessionStore.setState({ sessions: [{ id: "s1", type: "ssh", title: "lab-host", status: "connected", entryId: "x", vaultId: "L2" }] }));
    expect(lines()).toEqual(["Ran a command lab-host | 2m ago"]);
  });

  it("names no vault when only one is open", async () => {
    setup();
    await screen.findByText("Agent activity");
    expect(document.querySelector("[data-home-vault]")).toBeNull();
  });

  it("brings the entry's vault to front before it opens the entry's info", async () => {
    const { activateVault } = setupTwo([item({ tool: "rdp_screenshot", entryId: "e2" })]);
    await screen.findByText("Agent activity");
    fireEvent.click(screen.getByRole("button", { name: /Looked at a remote desktop/ }));
    await waitFor(() => expect(openDashboardForEntry).toHaveBeenCalledWith("e2"));
    expect(activateVault).toHaveBeenCalledWith("L2");
  });

  it("asks the log through an unlocked vault when the first is locked", async () => {
    setupTwo(ITEMS, [
      { id: "L1", name: "Work", unlocked: false },
      { id: "L2", name: "Lab", entries: [entry({ id: "e2", name: "lab-dc", entry_type: "rdp" })] },
    ]);
    await waitFor(() => expect(activity).toHaveBeenCalledWith({ limit: 6 }, "L2"));
  });
});
