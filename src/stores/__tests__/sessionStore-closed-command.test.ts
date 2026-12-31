/** A command session frees its terminal when it closes, from the main process or from the window. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const pushed = new Map<string, (payload: unknown) => void>();
const disposeCommandEntry = vi.fn();
vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});
vi.mock("../../components/sessions/CommandView", () => ({ disposeCommandEntry }));
vi.mock("../../components/sessions/TerminalView", () => ({ disposeTerminalEntry: vi.fn() }));

const { SESSION_CLOSED_EVENT, useSessionStore, watchClosedSessions } = await import("../sessionStore");

const COMMAND = { id: "s-cmd", type: "command" as const, title: "deploy", status: "connected" as const };
const VNC = { id: "s-vnc", type: "vnc" as const, title: "build-mac", status: "connected" as const };

beforeEach(() => {
  pushed.clear();
  disposeCommandEntry.mockClear();
  window.electron = {
    platform: "darwin",
    invoke: vi.fn(async () => null),
    send: vi.fn(),
    on: vi.fn((channel: string, cb: (payload: unknown) => void) => {
      pushed.set(channel, cb);
      return () => pushed.delete(channel);
    }),
    removeListener: vi.fn(),
  };
  useSessionStore.setState({ sessions: [COMMAND, VNC], activeSessionId: COMMAND.id });
});

describe("a command session the main process closed", () => {
  it("frees its terminal and leaves the tabs", () => {
    const stop = watchClosedSessions();
    pushed.get(SESSION_CLOSED_EVENT)?.({ sessionId: COMMAND.id });
    expect(disposeCommandEntry).toHaveBeenCalledWith(COMMAND.id);
    expect(useSessionStore.getState().sessions.map((s) => s.id)).toEqual([VNC.id]);
    stop();
  });

  it("does not free a terminal for a session that has none", () => {
    const stop = watchClosedSessions();
    pushed.get(SESSION_CLOSED_EVENT)?.({ sessionId: VNC.id });
    expect(disposeCommandEntry).not.toHaveBeenCalled();
    stop();
  });
});

describe("a command tab the person closes", () => {
  it("cancels the command and frees its terminal", async () => {
    await useSessionStore.getState().closeSession(COMMAND.id);

    expect(vi.mocked(window.electron.invoke).mock.calls).toEqual([["command_cancel", { sessionId: COMMAND.id }]]);
    expect(disposeCommandEntry).toHaveBeenCalledWith(COMMAND.id);
    expect(useSessionStore.getState().sessions.map((s) => s.id)).toEqual([VNC.id]);
  });
});
