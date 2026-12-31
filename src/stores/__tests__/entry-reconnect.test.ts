/** Reconnect in one tab of an entry that has several, with the real stores. */
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { EntryMeta } from "../../types/entry";

const invoke = vi.fn();
vi.mock("../../lib/electron", () => ({ invoke: (...args: unknown[]) => invoke(...args), listen: vi.fn(async () => () => undefined) }));
vi.mock("../../components/common/Toast", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("../../components/sessions/TerminalView", () => ({ disposeTerminalEntry: vi.fn() }));

const { useEntryStore } = await import("../entryStore");
const { useSessionStore } = await import("../sessionStore");
const { useTierStore } = await import("../tierStore");
const { useVaultStore } = await import("../vaultStore");

const rdp = { id: "r1", name: "DC-01", entry_type: "rdp", folder_id: null, parent_entry_id: null, config: {} } as unknown as EntryMeta;
const ssh = { id: "a1", name: "nas-01", entry_type: "ssh", folder_id: null, parent_entry_id: null, config: {} } as unknown as EntryMeta;
const dropped = (id: string) => ({ id, type: "ssh" as const, title: "nas-01", status: "disconnected" as const, error: "read ECONNRESET", entryId: "a1" });

const tabs = () => useSessionStore.getState().sessions.map((s) => ({ id: s.id, status: s.status, reconnecting: s.metadata?.reconnecting === true }));
const reconnect = (id: string) => useEntryStore.getState().reconnectSession(id);
const back = (id: string) => ({ id, status: "connected", reconnecting: false });

/** What each `ssh_session_create` in turn answers: a new session's id, or a failure. */
let answers: (string | Error)[];

beforeEach(() => {
  answers = ["new-1", "new-2"];
  invoke.mockReset();
  invoke.mockImplementation(async (command: string) => {
    if (command !== "ssh_session_create") return null;
    const answer = answers.shift()!;
    if (answer instanceof Error) throw answer;
    return answer;
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  useTierStore.setState({ isEntryLocked: () => false, maxConnections: -1 } as never);
  useEntryStore.setState({ entries: [ssh, rdp], folders: [] } as never);
  useSessionStore.setState({ sessions: [dropped("s-a"), dropped("s-b")], activeSessionId: "s-b" });
});

describe("two tabs of one entry", () => {
  it("reconnects the second and leaves nothing marked as reconnecting", async () => {
    await reconnect("s-b");

    expect(tabs()).toEqual([{ id: "s-a", status: "disconnected", reconnecting: false }, back("new-1")]);
  });

  it("reconnects both at the same time, each in its own tab", async () => {
    await Promise.all([reconnect("s-a"), reconnect("s-b")]);

    expect(tabs()).toEqual([back("new-1"), back("new-2")]);
  });

  it("keeps the tabs apart when one fails to reconnect and the other is tried after it", async () => {
    answers = [new Error("connect ECONNREFUSED"), "new-2"];

    await reconnect("s-a");
    await reconnect("s-b");

    expect(tabs()).toEqual([{ id: "s-a", status: "disconnected", reconnecting: false }, back("new-2")]);
  });
});

describe("a chat's remote desktop beside the person's own tab of the same entry", () => {
  afterEach(() => vi.useRealTimers());

  it("reconnects in its own tab and leaves the person's connection alone", async () => {
    vi.useFakeTimers();
    const mine = { id: "r1", type: "rdp" as const, title: "DC-01", status: "connected" as const, entryId: "r1" };
    useSessionStore.setState({ sessions: [mine, { ...mine, id: "chat-tab", status: "disconnected", chatId: "c1" }], activeSessionId: "r1" });
    invoke.mockImplementation(async (command: string) => (command === "rdp_connect" ? { width: 800, height: 600 } : null));

    const done = reconnect("chat-tab");
    await vi.advanceTimersByTimeAsync(3000);
    await done;

    const connects = invoke.mock.calls.filter(([command]) => command === "rdp_connect");
    expect(connects.map(([, args]) => (args as { sessionId: string }).sessionId)).toEqual(["chat-tab"]);
    expect(tabs()).toEqual([back("r1"), back("chat-tab")]);
  });
});

describe("Reconnect picked while the tab is still connecting", () => {
  it("is left alone, and the tab ends connected and not marked as reconnecting", async () => {
    useSessionStore.setState({ sessions: [], activeSessionId: null });
    let connected!: (id: string) => void;
    let closed!: () => void;
    invoke.mockImplementation((command: string) => {
      if (command === "ssh_session_create") return new Promise((resolve) => (connected = resolve));
      if (command === "terminal_close") return new Promise<void>((resolve) => (closed = () => resolve()));
      return Promise.resolve(null);
    });
    const opening = useEntryStore.getState().openEntry("a1");
    await vi.waitFor(() => expect(connected).toBeDefined());

    const again = reconnect(useSessionStore.getState().sessions[0].id);
    connected("new-1");
    await opening;
    closed?.();
    await again;

    expect(tabs()).toEqual([back("new-1")]);
  });
});

describe("a reconnect whose tab or entry changed meanwhile", () => {
  afterEach(() => vi.useRealTimers());

  const connects = (command: string) => invoke.mock.calls.filter(([c]) => c === command).length;

  it("does not bring back a tab closed while a remote desktop was waiting to reconnect", async () => {
    vi.useFakeTimers();
    const desktop = { id: "r1", type: "rdp" as const, title: "DC-01", status: "disconnected" as const, entryId: "r1" };
    const other = dropped("s-a");
    useSessionStore.setState({ sessions: [other, desktop], activeSessionId: "r1" });

    const done = reconnect("r1");
    useSessionStore.getState().removeSession("r1");
    await vi.advanceTimersByTimeAsync(3000);
    await done;

    expect(connects("rdp_connect")).toBe(0);
    expect(useSessionStore.getState().sessions).toEqual([other]);
  });

  it("finds the entry of a tab from a vault that is not in front in that vault's lists", async () => {
    useEntryStore.setState({ entries: [], shownVaultId: "front", byVault: { other: { entries: [ssh], hiddenEntries: [], folders: [] } } } as never);
    useSessionStore.setState({ sessions: [{ ...dropped("s-a"), vaultId: "other" }], activeSessionId: "s-a" });

    await reconnect("s-a");

    expect(tabs()).toEqual([back("new-1")]);
    useEntryStore.setState({ shownVaultId: null, byVault: {} } as never);
  });

  it("does not bring back a tab closed while the vault in front was being looked up", async () => {
    const { openVaults, activeVaultId, refreshOpenVaults } = useVaultStore.getState();
    let found!: () => void;
    const lookup = vi.fn(() => new Promise<void>((resolve) => (found = resolve)));
    onTestFinished(() => useVaultStore.setState({ openVaults, activeVaultId, refreshOpenVaults }));
    useVaultStore.setState({ openVaults: [], activeVaultId: null, refreshOpenVaults: lookup });
    // Unlocked, but the main process has not named the vault yet, so opening from it looks the name up.
    useVaultStore.setState({ isUnlocked: true });

    const done = reconnect("s-a");
    await vi.waitFor(() => expect(lookup).toHaveBeenCalled());
    useSessionStore.getState().removeSession("s-a");
    found();
    await done;

    expect(tabs().map((s) => s.id)).toEqual(["s-b"]);
    expect(connects("ssh_session_create")).toBe(0);
  });

  it("connects nothing and stops reconnecting when the entry is gone", async () => {
    useEntryStore.setState({ entries: [] } as never);

    await reconnect("s-a");

    expect(connects("ssh_session_create")).toBe(0);
    expect(tabs()[0]).toMatchObject({ id: "s-a", reconnecting: false });
  });

  it.each([
    ["was deleted", []],
    ["is a credential now", [{ ...ssh, entry_type: "credential" }]],
  ])("leaves the tab disconnected, saying so, when the entry %s", async (_, entries) => {
    useEntryStore.setState({ entries } as never);

    await reconnect("s-a");

    expect(useSessionStore.getState().sessions[0]).toMatchObject({ status: "disconnected", error: "This entry is no longer available." });
    expect(connects("ssh_session_create")).toBe(0);
  });
});
