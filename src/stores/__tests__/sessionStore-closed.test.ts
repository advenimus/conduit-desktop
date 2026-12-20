/** A session the main process closes (an agent, a chat ending, a lock) leaves the window's tabs too; nothing is closed again. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const pushed = new Map<string, (payload: unknown) => void>();
const invoke = vi.fn(async () => null);
vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const { SESSION_CLOSED_EVENT, useSessionStore, watchClosedSessions } = await import("../sessionStore");
const { HOME_SESSION_ID } = await import("../../lib/dashboardSessions");

const HOME = { id: HOME_SESSION_ID, type: "dashboard" as const, title: "Home", status: "connected" as const };
const SSH = { id: "s-ssh", type: "ssh" as const, title: "web-01", status: "connected" as const };
const VNC = { id: "s-vnc", type: "vnc" as const, title: "build-mac", status: "connected" as const };

const ids = () => useSessionStore.getState().sessions.map((s) => s.id);

beforeEach(() => {
  pushed.clear();
  invoke.mockClear();
  const on = vi.fn((channel: string, cb: (payload: unknown) => void) => {
    pushed.set(channel, cb);
    return () => pushed.delete(channel);
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on, removeListener: vi.fn() };
  useSessionStore.setState({ sessions: [HOME, SSH, VNC], activeSessionId: SSH.id });
});

describe("a session the main process closed", () => {
  it("leaves the tabs, and the next tab becomes active", () => {
    const stop = watchClosedSessions();
    pushed.get(SESSION_CLOSED_EVENT)?.({ sessionId: SSH.id });
    expect(ids()).toEqual([HOME_SESSION_ID, VNC.id]);
    expect(useSessionStore.getState().activeSessionId).toBe(VNC.id);
    stop();
  });

  it("is not closed again from the window", () => {
    const stop = watchClosedSessions();
    pushed.get(SESSION_CLOSED_EVENT)?.({ sessionId: VNC.id });
    expect(invoke).not.toHaveBeenCalled();
    stop();
  });

  it("changes nothing when the window has no tab for it or the message is not one", () => {
    const stop = watchClosedSessions();
    pushed.get(SESSION_CLOSED_EVENT)?.({ sessionId: "s-other" });
    pushed.get(SESSION_CLOSED_EVENT)?.({ id: SSH.id });
    pushed.get(SESSION_CLOSED_EVENT)?.(null);
    expect(ids()).toEqual([HOME_SESSION_ID, SSH.id, VNC.id]);
    stop();
  });

  it("stops following when unwatched", () => {
    const stop = watchClosedSessions();
    stop();
    expect(pushed.has(SESSION_CLOSED_EVENT)).toBe(false);
  });
});
