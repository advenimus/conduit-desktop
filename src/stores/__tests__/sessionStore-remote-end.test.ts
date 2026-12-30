/** A connection or shell that stops by itself: ended on purpose it takes its tab with it, otherwise the tab says what happened. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const pushed = new Map<string, (payload: unknown) => void>();
const invoke = vi.fn(async () => null);
vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const disposed = vi.hoisted(() => [] as string[]);
vi.mock("../../components/sessions/TerminalView", () => ({ disposeTerminalEntry: (id: string) => disposed.push(id) }));

const { useSessionStore, watchStoppedSessions } = await import("../sessionStore");

const SSH = { id: "s-ssh", type: "ssh" as const, title: "web-01", status: "connected" as const };
const RDP = { id: "s-rdp", type: "rdp" as const, title: "DC-01", status: "connected" as const, chatId: "c1" };

const tab = (id: string) => useSessionStore.getState().sessions.find((s) => s.id === id);
const stops = async (channel: string, payload: unknown) => {
  pushed.get(channel)?.(payload);
  await new Promise((resolve) => setTimeout(resolve, 0));
};

let unwatch: () => void;

beforeEach(() => {
  pushed.clear();
  invoke.mockClear();
  disposed.length = 0;
  const on = vi.fn((channel: string, cb: (payload: unknown) => void) => {
    pushed.set(channel, cb);
    return () => pushed.delete(channel);
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on, removeListener: vi.fn() };
  useSessionStore.setState({ sessions: [SSH, RDP], activeSessionId: SSH.id });
  unwatch = watchStoppedSessions();
});

describe("a session that was ended on purpose", () => {
  it("loses its tab, and what it held is freed", async () => {
    await stops("terminal:status", { sessionId: SSH.id, status: "disconnected", error: null, ended: true });

    expect(tab(SSH.id)).toBeUndefined();
    expect(invoke).toHaveBeenCalledWith("terminal_close", { sessionId: SSH.id });
    expect(disposed).toEqual([SSH.id]);
  });
});

describe("a session that was ended on purpose, shown as a chat's sub-tab", () => {
  it("goes too", async () => {
    await stops("rdp:status", { sessionId: RDP.id, status: "disconnected", error: null, ended: true });

    expect(tab(RDP.id)).toBeUndefined();
    expect(invoke).toHaveBeenCalledWith("rdp_disconnect", { sessionId: RDP.id });
  });
});

describe("any other stop", () => {
  it.each([["terminal:status", SSH], ["rdp:status", RDP]] as const)("keeps the tab of a %s, with what went wrong", async (channel, session) => {
    await stops(channel, { sessionId: session.id, status: "disconnected", error: "read ECONNRESET", ended: false });

    expect(tab(session.id)).toMatchObject({ status: "disconnected", error: "read ECONNRESET" });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("leaves a reconnecting session alone, even one said to be ended", async () => {
    useSessionStore.getState().updateSessionMetadata(SSH.id, { reconnecting: true });

    await stops("terminal:status", { sessionId: SSH.id, status: "disconnected", error: null, ended: true });

    expect(tab(SSH.id)).toMatchObject({ status: "connected" });
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("a status that is no stop", () => {
  it("leaves the tab as it is", async () => {
    await stops("rdp:status", { sessionId: RDP.id, status: "connected" });

    expect(tab(RDP.id)).toEqual(RDP);
  });
});

describe("after the watch is given up", () => {
  it.each([["terminal:status", SSH], ["rdp:status", RDP]] as const)("no %s reaches the tabs", async (channel, session) => {
    unwatch();

    await stops(channel, { sessionId: session.id, status: "disconnected", error: null, ended: true });

    expect(tab(session.id)).toEqual(session);
  });
});
