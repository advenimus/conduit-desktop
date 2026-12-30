/** A session an agent opens gets a tab and shows in the lists, but the window never moves the user to it. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const pushed = new Map<string, (payload: unknown) => void>();
vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const { SESSION_AGENT_OPENED_EVENT, useSessionStore, watchAgentOpenedSessions } = await import("../sessionStore");
const { findLeaf, getAllLeaves, useLayoutStore } = await import("../layoutStore");
const { CHAT_SESSION_ID, HOME_SESSION_ID } = await import("../../lib/dashboardSessions");
const { useVaultStore } = await import("../vaultStore");
const { ensurePinnedTabs } = await import("../../lib/openHome");

const layout = () => useLayoutStore.getState();
const sessions = () => useSessionStore.getState();
const firstPane = () => getAllLeaves(layout().root)[0];

function opened(payload: unknown) {
  pushed.get(SESSION_AGENT_OPENED_EVENT)?.(payload);
}

let stop: () => void;

beforeEach(() => {
  pushed.clear();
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
  sessions().clearAll();
  layout().resetLayout();
  useVaultStore.setState({ isUnlocked: true });
  ensurePinnedTabs();
  layout().setActiveSessionInPane(firstPane().id, CHAT_SESSION_ID);
  vi.mocked(window.electron.invoke).mockClear();
  stop = watchAgentOpenedSessions();
});

describe("a session an agent opens", () => {
  it.each([
    ["ssh", "nas-01"],
    ["rdp", "hd-dc01"],
    ["vnc", "build-mac"],
    ["local_shell", "Terminal"],
  ])("gets a %s tab and leaves the chat showing", (type, title) => {
    opened({ sessionId: "s-agent", type, title });

    expect(sessions().sessions.find((s) => s.id === "s-agent")).toMatchObject({ type, title, status: "connected" });
    expect(firstPane().sessionIds).toContain("s-agent");
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
    expect(sessions().activeSessionId).toBe(CHAT_SESSION_ID);
    expect(layout().focusedPaneId).toBe(firstPane().id);
    stop();
  });

  it("leaves the user where they are when they are not in the chat", () => {
    layout().setActiveSessionInPane(firstPane().id, HOME_SESSION_ID);

    opened({ sessionId: "s-agent", type: "ssh", title: "nas-01" });

    expect(firstPane().activeSessionId).toBe(HOME_SESSION_ID);
    expect(sessions().activeSessionId).toBe(HOME_SESSION_ID);
    stop();
  });

  it("leaves the user in a session of their own", () => {
    sessions().addSession({ id: "s-mine", type: "ssh", title: "mine", status: "connected" });

    opened({ sessionId: "s-agent", type: "rdp", title: "hd-dc01" });

    expect(firstPane().activeSessionId).toBe("s-mine");
    expect(sessions().activeSessionId).toBe("s-mine");
    stop();
  });

  it("leaves the user in the chat through several opened in a row", () => {
    opened({ sessionId: "s-1", type: "ssh", title: "one" });
    opened({ sessionId: "s-2", type: "local_shell", title: "Terminal" });
    opened({ sessionId: "s-3", type: "vnc", title: "three" });

    expect(firstPane().sessionIds).toEqual(expect.arrayContaining(["s-1", "s-2", "s-3"]));
    expect(firstPane().activeSessionId).toBe(CHAT_SESSION_ID);
    expect(sessions().activeSessionId).toBe(CHAT_SESSION_ID);
    stop();
  });

  it("does not hide the native web views, which only a switch of tab does", () => {
    opened({ sessionId: "s-agent", type: "ssh", title: "nas-01" });

    const channels = vi.mocked(window.electron.invoke).mock.calls.map((call) => call[0]);
    expect(channels).not.toContain("web_session_hide_all");
    stop();
  });

  it("is not added twice, and a message that is not a session changes nothing", () => {
    opened({ sessionId: "s-agent", type: "ssh", title: "nas-01" });
    opened({ sessionId: "s-agent", type: "ssh", title: "nas-01" });
    opened({ type: "ssh", title: "no id" });
    opened(null);

    expect(sessions().sessions.filter((s) => s.id === "s-agent")).toHaveLength(1);
    expect(sessions().sessions).toHaveLength(3);
    stop();
  });

  it("becomes the open tab when the pane has none", () => {
    layout().resetLayout();
    sessions().clearAll();

    opened({ sessionId: "s-agent", type: "ssh", title: "nas-01" });

    expect(findLeaf(layout().root, firstPane().id)?.activeSessionId).toBe("s-agent");
    stop();
  });
});

describe("a session the user opens", () => {
  it("still becomes the open tab", () => {
    sessions().addSession({ id: "s-mine", type: "ssh", title: "mine", status: "connected" });

    expect(firstPane().activeSessionId).toBe("s-mine");
    expect(sessions().activeSessionId).toBe("s-mine");
  });

  it("still becomes the open tab when a session was added behind it before", () => {
    opened({ sessionId: "s-agent", type: "ssh", title: "nas-01" });
    sessions().addSession({ id: "s-mine", type: "rdp", title: "mine", status: "connected" });

    expect(firstPane().activeSessionId).toBe("s-mine");
    expect(sessions().activeSessionId).toBe("s-mine");
  });
});
