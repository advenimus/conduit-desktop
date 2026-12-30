import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dashboardApi } from "../../../../lib/dashboardApi";
import { CHAT_SESSION_ID, HOME_SESSION_ID } from "../../../../lib/dashboardSessions";
import { ensurePinnedTabs } from "../../../../lib/openHome";
import { useChatSessionTabsStore } from "../../../../stores/chatSessionTabsStore";
import { findLeaf, getAllLeaves, useLayoutStore, type LayoutNode } from "../../../../stores/layoutStore";
import { useOpenSessionsStore, type OpenSession } from "../../../../stores/openSessionsStore";
import { useSessionStore } from "../../../../stores/sessionStore";
import type { RecentConnection } from "../../../../types/dashboard";
import { entry, minutesAgo } from "../../__tests__/fixtures";
import { showOpenSession } from "../../../../lib/showSession";
import { useOpenNow, useRecentEntries, type HomeOpenSession } from "../openNow";
import { seedHomeStores } from "./homeTestStores";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});
vi.mock("../../../../lib/dashboardApi", () => ({ dashboardApi: { historyRecent: vi.fn() } }));
const openChat = vi.fn(async (_chatId: string) => {});
vi.mock("../../../../stores/chatStore", () => ({ useChatStore: { getState: () => ({ openChat }) } }));

const recent = vi.mocked(dashboardApi.historyRecent);
const ENTRIES = Array.from({ length: 10 }, (_, i) => entry({ id: `e${i}`, name: `host-${i}`, entry_type: "ssh" }));

const recorded = (sessionId: string, entryId: string, over: Partial<OpenSession> = {}): OpenSession => ({
  sessionId, name: sessionId, connectionType: "ssh", vault: { kind: "personal", vaultId: "L1" }, entryId, openedBy: { kind: "manual" }, takenOver: false, ...over,
});
const history = (from = 0): RecentConnection[] =>
  ENTRIES.slice(from).map((e, i) => ({ entryId: e.id, protocol: "ssh", lastStartedAt: minutesAgo(i + 1), lastEndedAt: null, lastDurationMs: null, lastOutcome: "closed", count: 1 }));

beforeEach(() => {
  recent.mockReset();
  openChat.mockClear();
  useOpenSessionsStore.setState({ sessions: [] });
  useSessionStore.getState().clearAll();
  useLayoutStore.getState().resetLayout();
  useChatSessionTabsStore.setState({ shownByChat: {} });
});

afterEach(() => vi.useRealTimers());

describe("useOpenNow", () => {
  it("follows sessions as they connect and end", () => {
    seedHomeStores({ entries: ENTRIES });
    const { result } = renderHook(() => useOpenNow());
    expect(result.current).toEqual([]);
    act(() => useSessionStore.getState().addSession({ id: "e1", type: "ssh", title: "host-1", status: "connecting", entryId: "e1", vaultId: "L1" }));
    expect(result.current).toMatchObject([{ sessionId: "e1", connecting: true, entry: { name: "host-1" } }]);
    act(() => useOpenSessionsStore.setState({ sessions: [recorded("real", "e1")] }));
    expect(result.current).toHaveLength(1);
    act(() => useSessionStore.getState().replaceSessionId("e1", "real", { status: "connected" }));
    expect(result.current).toMatchObject([{ sessionId: "real", connecting: false }]);
    act(() => {
      useOpenSessionsStore.setState({ sessions: [] });
      useSessionStore.getState().updateSessionStatus("real", "disconnected", "gone");
    });
    expect(result.current).toEqual([]);
  });
});

describe("useRecentEntries", () => {
  const names = (rows: ReturnType<typeof useRecentEntries>) => rows?.map((r) => r.entry.name) ?? null;

  it("is null until the history was read, then has 6 rows with the open ones left out", async () => {
    recent.mockResolvedValue(history());
    seedHomeStores({ entries: ENTRIES });
    useOpenSessionsStore.setState({ sessions: [recorded("s0", "e0"), recorded("s2", "e2")] });
    const { result } = renderHook(() => useRecentEntries(true, true));
    expect(result.current).toBeNull();
    await act(async () => undefined);
    expect(names(result.current)).toEqual(["host-1", "host-3", "host-4", "host-5", "host-6", "host-7"]);
  });

  it("stays 6 rows long the moment another session opens, without waiting for a new load", async () => {
    recent.mockResolvedValue(history());
    seedHomeStores({ entries: ENTRIES });
    const { result } = renderHook(() => useRecentEntries(true, true));
    await act(async () => undefined);
    act(() => useOpenSessionsStore.setState({ sessions: [recorded("s0", "e0")] }));
    expect(names(result.current)).toEqual(["host-1", "host-2", "host-3", "host-4", "host-5", "host-6"]);
    expect(recent).toHaveBeenCalledTimes(1);
  });

  it("reads the history again after a session dropped and left its tab, so a failed try gets its mark", async () => {
    vi.useFakeTimers();
    recent.mockResolvedValue(history());
    seedHomeStores({ entries: ENTRIES, sessions: [{ id: "e1", type: "ssh", title: "host-1", status: "connecting", entryId: "e1", vaultId: "L1" }] });
    renderHook(() => useRecentEntries(true, true));
    await act(async () => undefined);
    act(() => useSessionStore.getState().updateSessionStatus("e1", "disconnected", "refused"));
    await act(async () => vi.advanceTimersByTime(800));
    expect(recent).toHaveBeenCalledTimes(2);
  });

  it("loads nothing while Home is not in view", async () => {
    seedHomeStores({ entries: ENTRIES });
    renderHook(() => useRecentEntries(false, true));
    await act(async () => undefined);
    expect(recent).not.toHaveBeenCalled();
  });
});

describe("showOpenSession", () => {
  const session = (over: Partial<HomeOpenSession> = {}): HomeOpenSession => ({
    sessionId: "s1", name: "web-01", kind: "ssh", entry: null, entryId: "e1", vaultId: "L1", connecting: false, usedBy: "Opened by you", chatId: null, ...over,
  });
  const layout = () => useLayoutStore.getState();
  const leaves = () => getAllLeaves(layout().root);
  const goHome = () => layout().setActiveSessionInPane(leaves()[0].id, HOME_SESSION_ID);

  beforeEach(() => {
    seedHomeStores({ entries: ENTRIES });
    ensurePinnedTabs();
  });

  it("brings the session's own tab forward in Home's pane, without splitting it", () => {
    useSessionStore.getState().addSession({ id: "s1", type: "ssh", title: "web-01", status: "connected" });
    goHome();
    showOpenSession(session());
    expect(leaves()).toHaveLength(1);
    expect(leaves()[0].activeSessionId).toBe("s1");
  });

  it("brings it forward in the pane it is in", () => {
    useSessionStore.getState().addSession({ id: "s1", type: "ssh", title: "web-01", status: "connected" });
    useSessionStore.getState().addSession({ id: "s2", type: "ssh", title: "db-01", status: "connected" });
    const leaf = (id: string, sessionIds: string[], activeSessionId: string): LayoutNode => ({ type: "leaf", id, sessionIds, activeSessionId });
    useLayoutStore.setState({
      root: { type: "branch", id: "br", direction: "horizontal", sizes: [50, 50], children: [leaf("left", [HOME_SESSION_ID, CHAT_SESSION_ID], HOME_SESSION_ID), leaf("right", ["s1", "s2"], "s2")] },
      focusedPaneId: "left",
    });
    showOpenSession(session());
    expect(findLeaf(layout().root, "right")?.activeSessionId).toBe("s1");
    expect(findLeaf(layout().root, "left")?.activeSessionId).toBe(HOME_SESSION_ID);
    expect(layout().focusedPaneId).toBe("right");
  });

  it("gives an outside agent's session that has no tab one, with its entry and vault, in front and in the same pane", () => {
    goHome();
    showOpenSession(session({ kind: "web", usedBy: "An agent is driving" }));
    expect(useSessionStore.getState().sessions.find((s) => s.id === "s1")).toEqual({ id: "s1", type: "web", title: "web-01", status: "connected", entryId: "e1", vaultId: "L1" });
    expect(leaves()).toHaveLength(1);
    expect(leaves()[0].activeSessionId).toBe("s1");
  });

  it("shows a chat's session in its chat, with a tab there or without one yet", () => {
    goHome();
    showOpenSession(session({ chatId: "c1" }));
    expect(useSessionStore.getState().sessions.find((s) => s.id === "s1")).toMatchObject({ chatId: "c1" });
    expect(leaves().flatMap((l) => l.sessionIds)).not.toContain("s1");
    expect(useChatSessionTabsStore.getState().shownByChat.c1).toBe("s1");
    expect(leaves()[0].activeSessionId).toBe(CHAT_SESSION_ID);

    goHome();
    showOpenSession(session({ chatId: "c1" }));
    expect(openChat).toHaveBeenCalledTimes(2);
    expect(leaves()[0].activeSessionId).toBe(CHAT_SESSION_ID);
  });

  it("brings forward the tab of its own that a chat's session was moved to", () => {
    useSessionStore.getState().addSession({ id: "s1", type: "ssh", title: "web-01", status: "connected" });
    goHome();
    showOpenSession(session({ chatId: "c1" }));
    expect(leaves()[0].activeSessionId).toBe("s1");
    expect(openChat).not.toHaveBeenCalled();
  });
});
