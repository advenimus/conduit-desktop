/** The renderer's list of live sessions follows the main process: read once, then every pushed change. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OPEN_SESSIONS_CHANGED_EVENT, useOpenSessionsStore, watchOpenSessions } from "../openSessionsStore";

const NAS = {
  sessionId: "s-1", name: "nas-01", connectionType: "ssh",
  vault: { kind: "personal", vaultId: "lineage-1" }, entryId: "e-1", openedBy: { kind: "manual" }, takenOver: false,
};
const DC = {
  sessionId: "s-2", name: "hd-dc01", connectionType: "rdp",
  vault: { kind: "team", vaultId: "tv-1" }, entryId: "e-2", openedBy: { kind: "external_agent", name: "Claude Code" }, takenOver: true,
};

const pushed = new Map<string, (payload: unknown) => void>();
let listed: unknown = [];

beforeEach(() => {
  pushed.clear();
  listed = [];
  const invoke = vi.fn(async (channel: string) => (channel === "open_sessions_list" ? listed : null));
  const on = vi.fn((channel: string, cb: (payload: unknown) => void) => {
    pushed.set(channel, cb);
    return () => pushed.delete(channel);
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on, removeListener: vi.fn() };
  useOpenSessionsStore.setState({ sessions: [] });
});

describe("open sessions store", () => {
  it("reads the live sessions from the main process", async () => {
    listed = [NAS, DC];
    await useOpenSessionsStore.getState().refresh();
    expect(useOpenSessionsStore.getState().sessions).toEqual([NAS, DC]);
  });

  it("follows every pushed change, and stops when unwatched", () => {
    const stop = watchOpenSessions();
    pushed.get(OPEN_SESSIONS_CHANGED_EVENT)?.([NAS]);
    expect(useOpenSessionsStore.getState().sessions).toEqual([NAS]);
    pushed.get(OPEN_SESSIONS_CHANGED_EVENT)?.([NAS, DC]);
    expect(useOpenSessionsStore.getState().sessions).toEqual([NAS, DC]);
    stop();
    expect(pushed.has(OPEN_SESSIONS_CHANGED_EVENT)).toBe(false);
  });

  it("keeps what it has when the main process sends something that is not a session list", async () => {
    const stop = watchOpenSessions();
    pushed.get(OPEN_SESSIONS_CHANGED_EVENT)?.([NAS]);
    pushed.get(OPEN_SESSIONS_CHANGED_EVENT)?.({ sessions: [] });
    pushed.get(OPEN_SESSIONS_CHANGED_EVENT)?.([{ sessionId: "x" }]);
    pushed.get(OPEN_SESSIONS_CHANGED_EVENT)?.([{ ...DC, takenOver: "yes" }]);
    pushed.get(OPEN_SESSIONS_CHANGED_EVENT)?.([{ ...DC, takenOver: undefined }]);
    listed = null;
    await useOpenSessionsStore.getState().refresh();
    stop();
    expect(useOpenSessionsStore.getState().sessions).toEqual([NAS]);
  });

  it("takes a chat's session with its chat's id and name, and nothing less", () => {
    const shell = { ...NAS, sessionId: "s-3", openedBy: { kind: "chat", chatId: "chat-1", name: "Patch servers" } };
    const stop = watchOpenSessions();
    pushed.get(OPEN_SESSIONS_CHANGED_EVENT)?.([shell]);
    pushed.get(OPEN_SESSIONS_CHANGED_EVENT)?.([{ ...shell, openedBy: { kind: "chat", name: "Patch servers" } }]);
    pushed.get(OPEN_SESSIONS_CHANGED_EVENT)?.([{ ...shell, openedBy: { kind: "chat", chatId: "chat-1", name: null } }]);
    stop();
    expect(useOpenSessionsStore.getState().sessions).toEqual([shell]);
  });
});
