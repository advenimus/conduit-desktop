import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useOpenSessionsStore, type OpenSession } from "../../stores/openSessionsStore";
import { useSessionStore, type ConnectionStatus } from "../../stores/sessionStore";
import { useOpenEntryCount, useOpenEntryIds } from "../openEntries";

const session = (sessionId: string, vaultId: string | null, entryId: string | null, over: Partial<OpenSession> = {}): OpenSession => ({
  sessionId,
  name: sessionId,
  connectionType: "ssh",
  vault: vaultId === null ? null : { kind: "personal", vaultId },
  entryId,
  openedBy: { kind: "manual" },
  takenOver: false,
  ...over,
});

const open = (...sessions: OpenSession[]) => act(() => useOpenSessionsStore.setState({ sessions }));

const tab = (id: string, status: ConnectionStatus, title = id) => ({ id, type: "web" as const, title, status });
const tabs = (...sessions: ReturnType<typeof tab>[]) => act(() => useSessionStore.setState({ sessions }));

/** Counts how often a tree that uses the hook is drawn. */
function watchVault(vaultId: string | null) {
  let draws = 0;
  const { result } = renderHook(() => {
    draws += 1;
    return useOpenEntryIds(vaultId);
  });
  return { ids: () => result.current, draws: () => draws };
}

beforeEach(() => {
  useOpenSessionsStore.setState({ sessions: [] });
  useSessionStore.setState({ sessions: [] });
});

describe("useOpenEntryIds", () => {
  it("has each entry of the vault once, however many sessions it has and whoever opened them", () => {
    const work = watchVault("L1");
    open(
      session("s1", "L1", "web-01"),
      session("s2", "L1", "web-01", { openedBy: { kind: "chat", chatId: "c1", name: "Check" } }),
      session("s3", "L1", "db-01", { openedBy: { kind: "external_agent", name: null } }),
    );
    expect([...work.ids()]).toEqual(["web-01", "db-01"]);
  });

  it("tells apart vaults that hold the same entry id", () => {
    const work = watchVault("L1");
    const lab = watchVault("L2");
    open(session("s1", "L2", "web-01"));
    expect(work.ids().size).toBe(0);
    expect([...lab.ids()]).toEqual(["web-01"]);
  });

  it("counts a session of no entry or of no vault nowhere", () => {
    const work = watchVault("L1");
    const none = watchVault(null);
    open(session("shell", null, null, { connectionType: "local_shell" }), session("typed-in", "L1", null));
    expect(work.ids().size).toBe(0);
    expect(none.ids().size).toBe(0);
  });

  it("is the same set, drawing nothing again, while another vault or a detail of a session changes", () => {
    const work = watchVault("L1");
    open(session("s1", "L1", "web-01"), session("s2", "L1", "db-01"));
    const [before, draws] = [work.ids(), work.draws()];
    open(session("s1", "L1", "web-01"), session("s2", "L1", "db-01"), session("s3", "L2", "lab-dc"));
    open(session("s2", "L1", "db-01", { takenOver: true }), session("s4", "L1", "web-01"));
    expect(work.ids()).toBe(before);
    expect(work.draws()).toBe(draws);
    open(session("s4", "L1", "web-01"));
    expect([...work.ids()]).toEqual(["web-01"]);
  });

  it("leaves out a session whose tab says it failed, and one that is connecting again", () => {
    const work = watchVault("L1");
    tabs(tab("page", "connected"));
    open(session("page", "L1", "grafana"), session("agents", "L1", "web-01"));
    expect([...work.ids()]).toEqual(["grafana", "web-01"]);
    tabs(tab("page", "disconnected"));
    expect([...work.ids()]).toEqual(["web-01"]);
    tabs(tab("page", "connecting"));
    expect([...work.ids()]).toEqual(["web-01"]);
    tabs(tab("page", "connected"));
    expect(work.ids().has("grafana")).toBe(true);
  });

  it("keeps an entry with a second session that is up", () => {
    const work = watchVault("L1");
    tabs(tab("first", "disconnected"), tab("second", "connected"));
    open(session("first", "L1", "grafana"), session("second", "L1", "grafana"));
    expect([...work.ids()]).toEqual(["grafana"]);
  });

  it("is the same set, drawing nothing again, while tabs change and no entry of this vault opens or drops", () => {
    const work = watchVault("L1");
    tabs(tab("s1", "connected"), tab("lab", "connected"));
    open(session("s1", "L1", "web-01"), session("lab", "L2", "web-01"));
    const [before, draws] = [work.ids(), work.draws()];
    tabs(tab("s1", "connected", "another title"), tab("lab", "disconnected"), tab("new", "connecting"));
    expect(work.ids()).toBe(before);
    expect(work.draws()).toBe(draws);
  });
});

describe("useOpenEntryCount", () => {
  it("counts entries, not sessions", () => {
    const { result } = renderHook(() => useOpenEntryCount("L1"));
    expect(result.current).toBe(0);
    open(session("s1", "L1", "web-01"), session("s2", "L1", "web-01"), session("s3", "L1", "db-01"), session("s4", "L2", "x"), session("sh", null, null));
    expect(result.current).toBe(2);
    tabs(tab("s3", "disconnected"));
    expect(result.current).toBe(1);
  });
});
