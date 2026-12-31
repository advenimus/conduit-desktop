/** A tab closed, or cleared by a lock, while its connect still goes on: the session that then opens has no tab, so it is closed. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EntryMeta } from "../../types/entry";

const invoke = vi.fn();
vi.mock("../../lib/electron", () => ({ invoke: (...args: unknown[]) => invoke(...args), listen: vi.fn(async () => () => undefined) }));
vi.mock("../../components/common/Toast", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("../../components/sessions/TerminalView", () => ({ disposeTerminalEntry: vi.fn() }));

const { useEntryStore, isConnectInFlight } = await import("../entryStore");
const { useSessionStore } = await import("../sessionStore");
const { useTierStore } = await import("../tierStore");

const entry = (entry_type: string) => ({ id: `e-${entry_type}`, name: entry_type, entry_type, folder_id: null, parent_entry_id: null, config: {} }) as unknown as EntryMeta;

const CONNECTS = ["ssh_session_create", "web_session_create", "rdp_connect", "vnc_connect"];
const CLOSES = ["terminal_close", "web_session_close", "rdp_disconnect", "vnc_disconnect"];

/** Each connect asked for, waiting for the test to answer it. */
let connects: { answer: (value: unknown) => void; fail: (error: Error) => void }[];
const closed = () => invoke.mock.calls.filter(([command]) => CLOSES.includes(command as string)).map(([command, args]) => [command, (args as { sessionId: string }).sessionId]);
const tabs = () => useSessionStore.getState().sessions.map((s) => ({ id: s.id, status: s.status }));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function open(type: string) {
  const asked = connects.length;
  const opening = useEntryStore.getState().openEntry(`e-${type}`);
  await vi.waitFor(() => expect(connects).toHaveLength(asked + 1));
  return { tabId: useSessionStore.getState().activeSessionId!, opening, ...connects[asked] };
}

beforeEach(() => {
  connects = [];
  invoke.mockReset();
  invoke.mockImplementation((command: string) =>
    CONNECTS.includes(command) ? new Promise((answer, fail) => connects.push({ answer, fail })) : Promise.resolve(null));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  useTierStore.setState({ isEntryLocked: () => false, maxConnections: -1 } as never);
  useEntryStore.setState({ entries: ["ssh", "web", "rdp", "vnc"].map(entry), folders: [] } as never);
  useSessionStore.getState().clearAll();
});

const TYPES = [
  ["ssh", "new-1", ["terminal_close", "new-1"]],
  ["web", "new-1", ["web_session_close", "new-1"]],
  ["rdp", { width: 800, height: 600 }, ["rdp_disconnect", "e-rdp"]],
  ["vnc", null, ["vnc_disconnect", "e-vnc"]],
] as const;

describe("a tab closed while its connect goes on", () => {
  it.each(TYPES)("closes the %s session that then opens, and brings no tab back", async (type, answer, close) => {
    const attempt = await open(type);
    await useSessionStore.getState().closeSession(attempt.tabId);
    invoke.mockClear();

    attempt.answer(answer);
    await attempt.opening;
    await settle();

    expect(closed()).toEqual([close]);
    expect(tabs()).toEqual([]);
  });

  it("does the same when a lock cleared the tabs", async () => {
    const attempt = await open("ssh");
    useSessionStore.getState().clearAll();

    attempt.answer("new-1");
    await attempt.opening;

    expect(closed()).toEqual([["terminal_close", "new-1"]]);
    expect(tabs()).toEqual([]);
  });
});

describe("the entry opened again while the closed tab's connect still hangs", () => {
  it.each(TYPES.slice(0, 2))("connects anew, and only the closed %s attempt's session is closed", async (type) => {
    const first = await open(type);
    await useSessionStore.getState().closeSession(first.tabId);
    const second = await open(type);
    invoke.mockClear();

    second.answer("new-2");
    await second.opening;
    first.answer("new-1");
    await first.opening;

    expect(closed()).toEqual([[type === "ssh" ? "terminal_close" : "web_session_close", "new-1"]]);
    expect(tabs()).toEqual([{ id: "new-2", status: "connected" }]);
  });

  it.each([
    ["rdp", { width: 800, height: 600 }],
    ["vnc", null],
  ])("leaves the new %s tab alone, whether the first connect then fails or answers", async (type, answer) => {
    const failed = await open(type);
    await useSessionStore.getState().closeSession(failed.tabId);
    const late = await open(type);
    await useSessionStore.getState().closeSession(late.tabId);
    const current = await open(type);
    current.answer(answer);
    await current.opening;
    await settle();
    invoke.mockClear();

    failed.fail(new Error("closed while connecting"));
    late.answer(answer);
    await Promise.all([failed.opening, late.opening]);
    await settle();

    expect(closed()).toEqual([]);
    expect(tabs()).toEqual([{ id: `e-${type}`, status: "connected" }]);
  });

  it("still ignores a double-click", async () => {
    const attempt = await open("ssh");

    await useEntryStore.getState().openEntry("e-ssh");

    expect(connects).toHaveLength(1);
    attempt.answer("new-1");
    await attempt.opening;
    expect(tabs()).toEqual([{ id: "new-1", status: "connected" }]);
  });
});

describe("connection ownership", () => {
  it.each(TYPES.slice(0, 2))("closes %s even if creation finishes before close returns", async (type, _, [close]) => {
    const attempt = await open(type);
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    invoke.mockImplementation((cmd, args) => cmd === close && args.sessionId === attempt.tabId ? pending : Promise.resolve());
    const closing = useSessionStore.getState().closeSession(attempt.tabId);
    attempt.answer("real");
    await attempt.opening;
    finish();
    await closing;
    expect(tabs()).toEqual([]);
    expect(closed()).toContainEqual([close, "real"]);
  });

  it.each(["ssh", "web"])("keeps a failed %s tab when opening another session", async (type) => {
    const first = await open(type);
    first.fail(new Error("Refused"));
    await first.opening;
    const next = await open(type);
    next.answer("real");
    await next.opening;
    expect(tabs()).toEqual([
      { id: first.tabId, status: "disconnected" },
      { id: "real", status: "connected" },
    ]);
  });

  it("blocks reconnect until the remote desktop answers", async () => {
    const attempt = await open("rdp");
    await attempt.opening;
    expect(isConnectInFlight(attempt.tabId)).toBe(true);
    await useEntryStore.getState().reconnectSession(attempt.tabId);
    expect(closed()).toEqual([]);
    attempt.answer({ width: 800, height: 600 });
    await settle();
    expect(isConnectInFlight(attempt.tabId)).toBe(false);
  });
});
