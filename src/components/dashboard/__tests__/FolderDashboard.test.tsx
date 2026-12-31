import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import FolderDashboard from "../FolderDashboard";
import { useEntryStore } from "../../../stores/entryStore";
import { useSessionStore } from "../../../stores/sessionStore";
import { useOpenSessionsStore } from "../../../stores/openSessionsStore";
import { useTierStore } from "../../../stores/tierStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { resetReachabilityCache } from "../reachability/useReachability";
import { resetPanelSettings, setAddressOnRight } from "../../vault-panel/panelSettings";
import { toast } from "../../common/Toast";
import type { EntryMeta, FolderData } from "../../../types/entry";
import type { ReachabilityResult, RecentConnection } from "../../../types/dashboard";
import { entry, folder, minutesAgo } from "./fixtures";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const api = vi.hoisted(() => ({ checkReachability: vi.fn(), historyRecent: vi.fn() }));
vi.mock("../../../lib/dashboardApi", () => ({ dashboardApi: api }));

const openDashboardForEntry = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/openDashboard", () => ({ openDashboardForEntry, openFolderView: vi.fn() }));

const FOLDERS: FolderData[] = [folder({ id: "f1", name: "Production" }), folder({ id: "f2", name: "Databases", parent_id: "f1" })];
const ENTRIES: EntryMeta[] = [
  entry({ id: "a", name: "db-01", entry_type: "ssh", folder_id: "f2", host: "10.0.0.4" }),
  entry({ id: "b", name: "DC-01", entry_type: "rdp", folder_id: "f1", host: "10.0.0.5" }),
  entry({ id: "c", name: "Domain Admin", entry_type: "credential", folder_id: "f2" }),
  entry({ id: "d", name: "Runbook", entry_type: "document", folder_id: "f1" }),
];

const openEntry = vi.fn(async (_id: string) => undefined);

const reach = (entryId: string, status: ReachabilityResult["status"], port = 22): ReachabilityResult => ({
  entryId,
  status,
  host: "h",
  port,
  latencyMs: status === "reachable" ? 24 : null,
  checkedAt: new Date().toISOString(),
});

const recent = (entryId: string, minutes: number): RecentConnection => ({
  entryId,
  protocol: "ssh",
  lastStartedAt: minutesAgo(minutes),
  lastEndedAt: null,
  lastDurationMs: null,
  lastOutcome: "closed",
  count: 1,
});

async function setup({ entries = ENTRIES, locked = [] as string[] } = {}) {
  useEntryStore.setState({ entries, folders: FOLDERS, openEntry } as never);
  useTierStore.setState({ lockedEntryIds: new Set(locked) } as never);
  const view = render(<FolderDashboard folderId="f1" />);
  await act(async () => undefined);
  return view;
}

const list = () => document.querySelector("[data-cv-folder-list]") as HTMLElement;
// Role queries over the whole view compute an accessible name for every row's buttons, which is slow in jsdom.
const header = () => document.querySelector("[data-cv-folder-header]") as HTMLElement;
const rowButtons = () => [...list().querySelectorAll<HTMLElement>("[data-cv-folder-row]")];
const nameOf = (row: HTMLElement) => row.querySelector("[data-cv-folder-name]")?.textContent ?? "";
const rowLabels = () => rowButtons().map(nameOf);
const rowFor = (name: string) => rowButtons().find((b) => nameOf(b) === name)!.parentElement as HTMLElement;

beforeEach(() => {
  openEntry.mockReset().mockImplementation(async () => undefined);
  openDashboardForEntry.mockReset();
  api.checkReachability.mockReset();
  api.historyRecent.mockReset().mockResolvedValue([recent("b", 5)]);
  useSessionStore.setState({ sessions: [] } as never);
  useVaultStore.setState({ isUnlocked: true });
  useOpenSessionsStore.setState({ sessions: [] });
  resetReachabilityCache();
  resetPanelSettings();
  setAddressOnRight(true);
});

afterEach(() => vi.restoreAllMocks());

describe("FolderDashboard header", () => {
  it("draws an SSH key in the SSH key color, not the login color", async () => {
    await setup({ entries: [entry({ id: "k1", name: "Deploy key", entry_type: "credential", credential_type: "ssh_key", folder_id: "f1" })] });
    expect(list().querySelector("svg.text-entry-sshkey")).not.toBeNull();
    expect(list().querySelector(".text-entry-credential")).toBeNull();
  });

  it("uses the pane's width, with entries and knowledge side by side when it is wide", async () => {
    const { container } = await setup();
    expect(container.firstElementChild).toHaveClass("@container");
    const header = container.querySelector(".border-b.border-hairline") as HTMLElement;
    expect((header.firstElementChild as HTMLElement).className.split(" ")).toEqual(expect.arrayContaining(["mx-auto", "w-full", "max-w-384", "px-4", "@xl:px-6"]));
    expect(header.className.split(" ")).not.toContain("p-6");
    const grid = list().closest(".grid") as HTMLElement;
    expect(grid.className).toContain("@5xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]");
  });

  it("puts the entry list before the knowledge section, so tab order matches the left-to-right layout", async () => {
    await setup();
    const knowledge = document.querySelector("[data-cv-folder-knowledge]") as HTMLElement;
    expect(list().compareDocumentPosition(knowledge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(knowledge.className).not.toMatch(/(^|[\s:])(col-start|row-start|order)-/);
  });

  it("sits on the sheet, leads with the folder's large chip and keeps the header texts", async () => {
    const { container } = await setup();
    expect(container.firstElementChild).toHaveClass("bg-sheet");
    expect(header().querySelector(".size-11 svg")).not.toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Production");
    expect(screen.getByText("4 entries · 1 sub-folder")).toBeInTheDocument();
    expect(container.querySelector(".bg-canvas, .bg-panel")).toBeNull();
  });

  it("counts the types in one text line, in Home's order, and drops the distribution bar, Recent Activity and Entry Age", async () => {
    const { container } = await setup();
    const tiles = container.querySelector("[data-cv-type-tiles]") as HTMLElement;
    expect(tiles.tagName).toBe("P");
    expect(tiles.querySelector(".border-card-border, svg")).toBeNull();
    expect([...tiles.children].map((t) => t.getAttribute("data-cv-type"))).toEqual(["ssh", "rdp", "document", "credential"]);
    for (const gone of ["Type Distribution", "Recent Activity", "Entry Age"]) {
      expect(screen.queryByText(gone)).toBeNull();
    }
  });

  it("names every type it counts", async () => {
    const types = ["ssh", "rdp", "vnc", "web", "command", "document", "credential"] as const;
    const all = types.map((entry_type) => entry({ id: entry_type, name: entry_type, entry_type, folder_id: "f1" }));
    const gateway = entry({ id: "g", name: "Edge", entry_type: "credential", credential_type: "rd_gateway", folder_id: "f1" });
    const { container } = await setup({ entries: [...all, gateway] });
    const tiles = container.querySelector("[data-cv-type-tiles]") as HTMLElement;
    expect(tiles.textContent).toBe("SSH 1 · RDP 1 · VNC 1 · Web 1 · Command 1 · Document 1 · Credential 1 · RD Gateway 1");
  });

  it("counts RD Gateways apart from credentials", async () => {
    const gateway = entry({ id: "g", name: "Edge", entry_type: "credential", credential_type: "rd_gateway", folder_id: "f1" });
    const { container } = await setup({ entries: [ENTRIES[2], gateway] });
    const tiles = container.querySelector("[data-cv-type-tiles]") as HTMLElement;
    expect([...tiles.children].map((t) => t.textContent)).toEqual(["Credential 1", " · RD Gateway 1"]);
  });

  it("offers Check all, Open all as the primary button, and New entry for this folder", async () => {
    await setup();
    expect(screen.getByRole("button", { name: "Check all" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Open all" })).toHaveClass("bg-btn-primary");
    const onNew = vi.fn();
    document.addEventListener("conduit:new-entry", onNew, { once: true });
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    expect((onNew.mock.calls[0][0] as CustomEvent).detail).toEqual({ folderId: "f1" });
  });
});

describe("FolderDashboard list", () => {
  it("lists every entry below the folder by name with host, sub-folder path and last connected", async () => {
    await setup();
    expect(api.historyRecent).toHaveBeenCalledWith({ limit: 50 });
    expect(rowLabels()).toEqual(["db-01", "DC-01", "Domain Admin", "Runbook"]);
    expect(rowFor("db-01").textContent).toContain("10.0.0.4 · in Databases");
    expect(within(rowFor("db-01")).getByText("10.0.0.4")).toHaveClass("tabular-nums");
    expect(rowFor("db-01").querySelector(".font-mono")).toBeNull();
    expect(within(rowFor("Domain Admin")).getByText("in Databases")).toBeInTheDocument();
    expect(within(rowFor("DC-01")).getByText("5m ago")).toBeInTheDocument();
  });

  it("marks the entries that have an open session, and no other", async () => {
    useVaultStore.setState({ activeVaultId: "v1" });
    useOpenSessionsStore.setState({ sessions: [{ sessionId: "s1", entryId: "b", vault: { vaultId: "v1" } }, { sessionId: "s2", entryId: "a", vault: { vaultId: "v2" } }] } as never);
    await setup();
    expect(rowButtons().filter((row) => row.querySelector("[data-live]")).map(nameOf)).toEqual(["DC-01"]);
    expect(within(rowFor("DC-01")).getByRole("img", { name: "Connected" })).toBeInTheDocument();
  });

  it("gives the choice of order a line of its own rather than cutting it short", async () => {
    await setup();
    const sort = screen.getByText("Sort by").parentElement!;
    expect(sort).toHaveClass("basis-46", "grow");
    expect(sort.parentElement).toHaveClass("flex-wrap");
  });

  it("filters by the search and says when nothing matches", async () => {
    await setup();
    fireEvent.change(screen.getByPlaceholderText("Search this folder"), { target: { value: "10.0.0.5" } });
    expect(rowLabels()).toEqual(["DC-01"]);
    fireEvent.change(screen.getByPlaceholderText("Search this folder"), { target: { value: "zzz" } });
    expect(screen.getByText("No entries match your search")).toHaveClass("text-body", "text-ink-muted");
  });

  it("sorts by the chosen order", async () => {
    await setup();
    const select = screen.getByLabelText("Sort by") as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual(["Name", "Type", "Last connected", "Status"]);
    fireEvent.change(select, { target: { value: "type" } });
    expect(rowLabels()).toEqual(["Domain Admin", "Runbook", "DC-01", "db-01"]);
    fireEvent.change(select, { target: { value: "last-connected" } });
    expect(rowLabels()[0]).toBe("DC-01");
  });

  it("sorts an RD Gateway by its own name, not among the credentials", async () => {
    const gateway = entry({ id: "g", name: "a-gateway", entry_type: "credential", credential_type: "rd_gateway", folder_id: "f1" });
    const login = entry({ id: "l", name: "b-login", entry_type: "credential", folder_id: "f1" });
    const server = entry({ id: "r", name: "c-server", entry_type: "rdp", folder_id: "f1" });
    await setup({ entries: [gateway, login, server] });
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "type" } });
    expect(rowLabels()).toEqual(["b-login", "a-gateway", "c-server"]);
  });

  it("opens a row, and opens a credential's info instead", async () => {
    await setup();
    fireEvent.click(rowButtons()[0]);
    expect(openEntry).toHaveBeenCalledWith("a");
    fireEvent.click(rowButtons()[2]);
    expect(openDashboardForEntry).toHaveBeenCalledWith("c");
    expect(openEntry).toHaveBeenCalledTimes(1);
  });

  it("gives rows Check if it is up (with a host only), Open (not for credentials) and View info", async () => {
    await setup();
    const titles = (name: string) => [...rowFor(name).querySelectorAll(":scope > span button")].map((b) => b.getAttribute("title"));
    expect(titles("db-01")).toEqual(["Check if it is up", "Open", "View info"]);
    expect(titles("Domain Admin")).toEqual(["View info"]);
    expect(titles("Runbook")).toEqual(["Open", "View info"]);
    fireEvent.click(within(rowFor("Runbook")).getByTitle("View info"));
    expect(openDashboardForEntry).toHaveBeenCalledWith("d");
    fireEvent.click(within(rowFor("DC-01")).getByTitle("Open"));
    expect(openEntry).toHaveBeenCalledWith("b");
  });

  it("checks one row, disables its button while it runs and shows the badge", async () => {
    let resolve!: (r: ReachabilityResult) => void;
    api.checkReachability.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    await setup();
    const button = within(rowFor("DC-01")).getByTitle("Check if it is up");
    fireEvent.click(button);
    expect(api.checkReachability).toHaveBeenCalledWith({ entryId: "b" });
    expect(button).toBeDisabled();
    expect(within(rowFor("DC-01")).getByText("Checking...")).toBeInTheDocument();
    await act(async () => resolve(reach("b", "refused", 3389)));
    expect(button).toBeEnabled();
    const badge = within(rowFor("DC-01")).getByText("Port closed");
    expect(badge).toHaveClass("text-warning");
    expect(badge).toHaveAttribute("title", "Nothing is listening on port 3389");
  });
});

describe("FolderDashboard with addresses turned off", () => {
  /** Every word, tooltip and spoken name the list holds. */
  const everythingSaid = () =>
    [list().textContent ?? "", ...[...list().querySelectorAll("*")].flatMap((el) => ["title", "aria-label", "data-vault"].map((a) => el.getAttribute(a) ?? ""))].join("\n");

  const pointAtEveryCutLine = () => {
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(500);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(50);
    for (const el of list().querySelectorAll("span")) fireEvent.pointerEnter(el);
  };

  it("shows no host in words, tooltips or spoken names, and keeps the sub-folder path without a separator", async () => {
    setAddressOnRight(false);
    await setup();
    pointAtEveryCutLine();
    expect(everythingSaid()).not.toContain("10.0.0.");
    expect(within(rowFor("db-01")).getByText("in Databases")).toHaveTextContent(/^in Databases$/);
    expect(rowFor("db-01").textContent).not.toContain("·");
    expect(rowFor("DC-01").textContent).not.toContain("·");
  });

  it("gives a name with nothing left to say beside it the whole line", async () => {
    setAddressOnRight(false);
    await setup();
    const name = (row: string) => rowFor(row).querySelector("[data-cv-folder-name]");
    expect(name("DC-01")).not.toHaveClass("@xl/list:w-2/5");
    expect(name("db-01")).toHaveClass("@xl/list:w-2/5");
  });

  it("follows the switch while the page is open", async () => {
    await setup();
    expect(rowFor("DC-01").textContent).toContain("10.0.0.5");
    act(() => setAddressOnRight(false));
    expect(rowFor("DC-01").textContent).not.toContain("10.0.0.5");
    act(() => setAddressOnRight(true));
    expect(rowFor("DC-01").textContent).toContain("10.0.0.5");
  });

  it("shows no host before the saved choice is read", async () => {
    resetPanelSettings();
    await setup();
    expect(list().textContent).not.toContain("10.0.0.");
  });
});

describe("FolderDashboard list columns", () => {
  const stateColumn = (name: string) => rowFor(name).querySelector("[data-cv-folder-state]");

  it("keeps the column for the state before the first check, so the addresses do not move when the answers come in", async () => {
    api.checkReachability.mockResolvedValue(reach("b", "reachable", 3389));
    await setup();
    for (const name of rowLabels()) expect(stateColumn(name)).toHaveClass("@md/list:w-28", "@md/list:flex");
    await act(async () => fireEvent.click(within(rowFor("DC-01")).getByTitle("Check if it is up")));
    expect(stateColumn("DC-01")).toHaveTextContent("Up");
    expect(stateColumn("Runbook")).toHaveClass("@md/list:w-28", "@md/list:flex");
  });

  it("has no such column when nothing in the list can be checked", async () => {
    await setup({ entries: [ENTRIES[2], ENTRIES[3]] });
    expect(list().querySelector("[data-cv-folder-state]")).toBeNull();
  });

  it("gives the room of the time to the name in a narrow list, until a state has to stay clear of the actions", async () => {
    api.checkReachability.mockResolvedValue(reach("a", "reachable"));
    await setup();
    const time = (name: string) => rowFor(name).querySelector("span.w-24") as HTMLElement;
    expect(time("DC-01")).toHaveTextContent("5m ago");
    expect(time("DC-01")).not.toHaveClass("hidden");
    expect(time("db-01")).toHaveClass("hidden", "@md/list:block");
    fireEvent.click(within(rowFor("db-01")).getByRole("button", { name: "Check if it is up" }));
    await act(async () => undefined);
    expect(stateColumn("db-01")).toHaveTextContent(/./);
    expect(time("db-01")).not.toHaveClass("hidden");
  });

  it("gives a name without an address the whole line", async () => {
    await setup();
    const name = (row: string) => rowFor(row).querySelector("[data-cv-folder-name]");
    expect(name("DC-01")).toHaveClass("@xl/list:w-2/5");
    expect(name("Runbook")).not.toHaveClass("@xl/list:w-2/5");
  });
});

describe("FolderDashboard Open all", () => {
  it("opens connection entries one after another and skips documents, credentials and locked entries", async () => {
    await setup({ locked: ["a"] });
    fireEvent.click(screen.getByRole("button", { name: "Open all" }));
    await act(async () => undefined);
    expect(openEntry.mock.calls).toEqual([["b"]]);
  });

  it("stops before the next entry when the view closes or the vault locks", async () => {
    const pending: Array<() => void> = [];
    openEntry.mockImplementation(() => new Promise<undefined>((resolve) => pending.push(() => resolve(undefined))));
    const both = [...ENTRIES, entry({ id: "e", name: "web-02", entry_type: "web", folder_id: "f1", host: "intra" })];

    const view = await setup({ entries: both });
    fireEvent.click(screen.getByRole("button", { name: "Open all" }));
    await act(async () => undefined);
    expect(openEntry).toHaveBeenCalledTimes(1);
    view.unmount();
    await act(async () => pending.shift()!());
    expect(openEntry).toHaveBeenCalledTimes(1);

    openEntry.mockClear();
    await setup({ entries: both });
    fireEvent.click(screen.getByRole("button", { name: "Open all" }));
    await act(async () => undefined);
    expect(openEntry).toHaveBeenCalledTimes(1);
    act(() => useVaultStore.setState({ isUnlocked: false }));
    await act(async () => pending.shift()!());
    expect(openEntry).toHaveBeenCalledTimes(1);
  });

  it("asks first above five and opens the listed ones on confirm", async () => {
    const many = Array.from({ length: 6 }, (_, i) =>
      entry({ id: `s${i}`, name: `srv-${i}`, entry_type: "ssh", folder_id: "f1", host: `10.0.1.${i}` }),
    );
    await setup({ entries: [...many, ENTRIES[3]] });
    fireEvent.click(screen.getByRole("button", { name: "Open all" }));
    expect(openEntry).not.toHaveBeenCalled();
    expect(screen.getByText("Open 6 connections?")).toBeInTheDocument();
    expect(screen.getByText("This opens 6 sessions at once. Commands and documents are not opened.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open 6" }));
    await act(async () => undefined);
    expect(openEntry.mock.calls.map((c) => c[0])).toEqual(["s0", "s1", "s2", "s3", "s4", "s5"]);
  });

  it("does not ask for exactly five, and Cancel opens nothing above five", async () => {
    const five = Array.from({ length: 5 }, (_, i) => entry({ id: `s${i}`, name: `srv-${i}`, entry_type: "vnc", folder_id: "f1" }));
    const { unmount } = await setup({ entries: five });
    fireEvent.click(screen.getByRole("button", { name: "Open all" }));
    await act(async () => undefined);
    expect(openEntry).toHaveBeenCalledTimes(5);
    unmount();

    openEntry.mockClear();
    await setup({ entries: [...five, entry({ id: "s5", name: "srv-5", entry_type: "web", folder_id: "f1" })] });
    fireEvent.click(screen.getByRole("button", { name: "Open all" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Open 6 connections?")).toBeNull();
    expect(openEntry).not.toHaveBeenCalled();
  });

  it("is disabled with a reason when nothing can open", async () => {
    await setup({ entries: [ENTRIES[2], ENTRIES[3]] });
    const button = screen.getByRole("button", { name: "Open all" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "Nothing to open here");
  });
});

describe("FolderDashboard Check all", () => {
  it("checks the listed entries in order, four at a time, with the progress label", async () => {
    const many = Array.from({ length: 6 }, (_, i) =>
      entry({ id: `s${i}`, name: `srv-${i}`, entry_type: "ssh", folder_id: "f1", host: `10.0.1.${i}` }),
    );
    const pending: { id: string; resolve: (r: ReachabilityResult) => void }[] = [];
    api.checkReachability.mockImplementation(({ entryId }: { entryId: string }) =>
      new Promise((resolve) => pending.push({ id: entryId, resolve })),
    );
    await setup({ entries: [...many, ENTRIES[3]] });
    fireEvent.click(screen.getByRole("button", { name: "Check all" }));
    await act(async () => undefined);
    expect(pending.map((p) => p.id)).toEqual(["s0", "s1", "s2", "s3"]);
    const busy = screen.getByRole("button", { name: "Checking 0 of 6..." });
    expect(busy).toBeDisabled();

    await act(async () => pending[0].resolve(reach("s0", "reachable")));
    expect(screen.getByRole("button", { name: "Checking 1 of 6..." })).toBeInTheDocument();
    expect(pending.map((p) => p.id)).toEqual(["s0", "s1", "s2", "s3", "s4"]);

    await act(async () => {
      for (let i = 1; i < 6; i++) {
        await Promise.resolve();
        pending[i]?.resolve(reach(pending[i].id, "timeout"));
      }
    });
    await act(async () => {
      pending[5]?.resolve(reach("s5", "timeout"));
    });
    expect(screen.getByRole("button", { name: "Check all" })).toBeEnabled();
    expect(within(rowFor("srv-0")).getByText("Up")).toHaveClass("text-success");
    expect(within(rowFor("srv-5")).getByText("No answer")).toBeInTheDocument();
  });

  it("checks at most 50 and says so", async () => {
    const info = vi.spyOn(toast, "info").mockImplementation(() => "t");
    const many = Array.from({ length: 52 }, (_, i) =>
      entry({ id: `s${String(i).padStart(2, "0")}`, name: `srv-${String(i).padStart(2, "0")}`, entry_type: "rdp", folder_id: "f1", host: "h" }),
    );
    api.checkReachability.mockImplementation(async ({ entryId }: { entryId: string }) => reach(entryId, "reachable"));
    await setup({ entries: many });
    await act(async () => {
      fireEvent.click(within(header()).getByRole("button", { name: "Check all" }));
    });
    await act(async () => undefined);
    expect(api.checkReachability).toHaveBeenCalledTimes(50);
    expect(api.checkReachability.mock.calls.map((c) => c[0].entryId)).not.toContain("s50");
    expect(info).toHaveBeenCalledWith("Checked the first 50 entries", "Search or sort the list to check others.");
  });
});

describe("FolderDashboard empty", () => {
  it("keeps the empty state and its New entry primary button", async () => {
    await setup({ entries: [] });
    expect(screen.getByText("This folder is empty")).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: "New entry" });
    const primary = buttons.find((b) => b.className.includes("bg-btn-primary"))!;
    expect(screen.getByRole("button", { name: "Open all" })).not.toHaveClass("bg-btn-primary");
    const onNew = vi.fn();
    document.addEventListener("conduit:new-entry", onNew, { once: true });
    fireEvent.click(primary);
    expect(onNew).toHaveBeenCalled();
    expect(screen.queryByPlaceholderText("Search this folder")).toBeNull();
  });

  it("gives the knowledge section the full width instead of a second column", async () => {
    await setup({ entries: [] });
    const knowledge = document.querySelector("[data-cv-folder-knowledge]") as HTMLElement;
    const grid = knowledge.parentElement as HTMLElement;
    expect(grid).toHaveClass("grid", "grid-cols-1");
    expect(grid.className).not.toMatch(/@5xl:grid-cols/);
    expect(grid.children).toHaveLength(1);
  });
});

describe("FolderDashboard rows of open entries", () => {
  const openTab = (entryId: string) =>
    useSessionStore.setState({
      sessions: [{ id: entryId, type: "rdp", title: "DC-01", status: "connected", entryId, vaultId: "v1" }],
      activeSessionId: null,
    });

  // isUnlocked and the rest follow from the open vault in front.
  beforeEach(() => useVaultStore.setState({ openVaults: [{ id: "v1", kind: "personal", name: null, teamId: null, path: "/v/Acme.conduit", displayName: "Acme", unlocked: true, lockedReason: null }], activeVaultId: "v1" }));

  it("go to the open session instead of connecting again", async () => {
    openTab("b");
    await setup();
    fireEvent.click(within(rowFor("DC-01")).getByTitle("Open"));
    expect(openEntry).not.toHaveBeenCalled();
  });

  it("are skipped by Open all, which asks only about what it will open", async () => {
    const many = Array.from({ length: 6 }, (_, i) => entry({ id: `s${i}`, name: `srv-${i}`, entry_type: "rdp", folder_id: "f1" }));
    openTab("s2");
    await setup({ entries: many });
    fireEvent.click(screen.getByRole("button", { name: "Open all" }));
    await act(async () => undefined);
    expect(screen.queryByText(/Open \d+ connections/)).toBeNull();
    expect(openEntry.mock.calls.map((c) => c[0])).toEqual(["s0", "s1", "s3", "s4", "s5"]);
  });

  it("are not jumped to when one is opened while Open all is still going", async () => {
    const onScreen = { id: "shell", type: "local_shell" as const, title: "Terminal", status: "connected" as const };
    const desktops = ["s0", "s1"].map((id) => entry({ id, name: id, entry_type: "rdp", folder_id: "f1" }));
    useSessionStore.getState().addSession(onScreen);
    openEntry.mockImplementation(async (id) => {
      if (id === "s0") useSessionStore.setState((s) => ({ sessions: [...s.sessions, { id: "s1", type: "rdp", title: "s1", status: "connected", entryId: "s1", vaultId: "v1" }] }));
    });
    await setup({ entries: desktops });

    fireEvent.click(screen.getByRole("button", { name: "Open all" }));
    await act(async () => undefined);

    expect(openEntry.mock.calls.map((c) => c[0])).toEqual(["s0"]);
    expect(useSessionStore.getState().activeSessionId).toBe("shell");
  });

  it("leave Open all with nothing to do, and it says so", async () => {
    const info = vi.spyOn(toast, "info");
    openTab("b");
    await setup({ entries: [ENTRIES[1]] });
    fireEvent.click(screen.getByRole("button", { name: "Open all" }));
    expect(openEntry).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith("Everything here is already open");
  });
});
