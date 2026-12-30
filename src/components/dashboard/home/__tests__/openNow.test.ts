import { describe, expect, it, vi } from "vitest";
import type { OpenSession } from "../../../../stores/openSessionsStore";
import type { Session } from "../../../../stores/sessionStore";
import type { EntryMeta } from "../../../../types/entry";
import { entry, minutesAgo } from "../../__tests__/fixtures";
import type { HomeVault } from "../homeVaults";
import type { VaultRecentConnection } from "../homeFeeds";
import { openNowOf, recentEntriesOf } from "../openNow";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const WEB = entry({ id: "web-01", name: "web-01", entry_type: "ssh" });
const DC = entry({ id: "dc", name: "DC-01", entry_type: "rdp" });
const LAB_WEB = entry({ id: "web-01", name: "lab web", entry_type: "ssh" });

const vault = (id: string, entries: EntryMeta[]): HomeVault => ({
  vault: { id, kind: "personal", name: id, path: null, unlocked: true },
  entries,
  hiddenEntries: [],
  folders: [],
});
const VAULTS = [vault("L1", [WEB, DC]), vault("L2", [LAB_WEB])];

const recorded = (sessionId: string, over: Partial<OpenSession> = {}): OpenSession => ({
  sessionId,
  name: sessionId,
  connectionType: "ssh",
  vault: { kind: "personal", vaultId: "L1" },
  entryId: "web-01",
  openedBy: { kind: "manual" },
  takenOver: false,
  ...over,
});
const tab = (id: string, over: Partial<Session> = {}): Session => ({ id, type: "ssh", title: id, status: "connected", entryId: "web-01", vaultId: "L1", ...over });
const ids = (sessions: readonly { sessionId: string }[]) => sessions.map((s) => s.sessionId);

const CHAT = { kind: "chat", chatId: "c1", name: "Patch" } as const;
const AGENT = { kind: "external_agent", name: "Claude Code" } as const;

describe("openNowOf", () => {
  it("lists the newest first, each with its entry from its own vault", () => {
    const sessions = openNowOf([recorded("a"), recorded("b", { vault: { kind: "personal", vaultId: "L2" } })], [tab("a"), tab("b", { vaultId: "L2" })], VAULTS);
    expect(ids(sessions)).toEqual(["b", "a"]);
    expect(sessions.map((s) => s.entry)).toEqual([LAB_WEB, WEB]);
    expect(sessions.map((s) => s.vaultId)).toEqual(["L2", "L1"]);
  });

  it.each([
    [recorded("a"), "Opened by you"],
    [recorded("a", { openedBy: CHAT }), "A chat is driving"],
    [recorded("a", { openedBy: AGENT }), "An agent is driving"],
    [recorded("a", { openedBy: CHAT, takenOver: true }), "You have control"],
    [recorded("a", { openedBy: AGENT, takenOver: true }), "You have control"],
  ])("says who is using it", (session, words) => {
    expect(openNowOf([session], [tab("a")], VAULTS)[0].usedBy).toBe(words);
  });

  it("goes by the tab's name, and by the session's own when no tab shows it", () => {
    expect(openNowOf([recorded("a", { name: "web-01" })], [tab("a", { title: "logs" })], VAULTS)[0].name).toBe("logs");
    expect(openNowOf([recorded("a", { name: "web-01", openedBy: AGENT })], [], VAULTS)[0].name).toBe("web-01");
  });

  it("has a shell on this computer, with no entry and no vault", () => {
    const shell = recorded("sh", { name: "Local Shell", connectionType: "local_shell", vault: null, entryId: null });
    expect(openNowOf([shell], [], VAULTS)).toEqual([
      { sessionId: "sh", name: "Local Shell", kind: "local_shell", entry: null, entryId: null, vaultId: null, connecting: false, usedBy: "Opened by you", chatId: null },
    ]);
  });

  it("has no entry for a session whose entry is gone from its vault", () => {
    expect(openNowOf([recorded("b", { entryId: "gone" })], [], VAULTS)[0]).toMatchObject({ sessionId: "b", entry: null });
  });

  it("shows nothing of a locked vault: not a tab still connecting, and not a session that connects after the lock", () => {
    const connecting = tab("web-01", { status: "connecting" });
    expect(ids(openNowOf([], [connecting], VAULTS))).toEqual(["web-01"]);
    const [, onlyLab] = VAULTS;
    expect(openNowOf([], [connecting], [onlyLab])).toEqual([]);
    expect(openNowOf([recorded("late")], [connecting], [onlyLab])).toEqual([]);
    expect(openNowOf([recorded("late")], [tab("late")], [onlyLab])).toEqual([]);
    expect(openNowOf([recorded("late")], [tab("late")], [])).toEqual([]);
  });

  it("shows a session that is still connecting, which only its tab knows, before the others", () => {
    const sessions = openNowOf([recorded("a")], [tab("dc", { type: "rdp", title: "DC-01", status: "connecting", entryId: "dc" }), tab("a")], VAULTS);
    expect(sessions.map((s) => [s.sessionId, s.connecting])).toEqual([["dc", true], ["a", false]]);
    expect(sessions[0]).toMatchObject({ entry: DC, kind: "rdp", usedBy: "Opened by you" });
  });

  it("shows a session once while its tab waits for the session's own id", () => {
    const connecting = tab("web-01", { status: "connecting" });
    expect(ids(openNowOf([recorded("real")], [connecting], VAULTS))).toEqual(["web-01"]);
    expect(ids(openNowOf([recorded("real")], [tab("real")], VAULTS))).toEqual(["real"]);
    expect(ids(openNowOf([recorded("dc", { connectionType: "rdp", entryId: "dc" })], [tab("dc", { status: "connecting", entryId: "dc" })], VAULTS))).toEqual(["dc"]);
  });

  it("shows a second session of an entry while it connects, beside the first and an agent's", () => {
    const sessions = openNowOf([recorded("first"), recorded("agents", { openedBy: AGENT })], [tab("first"), tab("web-01", { status: "connecting" })], VAULTS);
    expect(ids(sessions)).toEqual(["web-01", "agents", "first"]);
  });

  it("leaves out a session that dropped, whether or not the main process still holds it", () => {
    expect(openNowOf([], [tab("a", { status: "disconnected" })], VAULTS)).toEqual([]);
    expect(openNowOf([recorded("page", { connectionType: "web" })], [tab("page", { type: "web", status: "disconnected" })], VAULTS)).toEqual([]);
  });

  it("leaves out a command an agent runs, which has no view, and shows a person's own", () => {
    expect(openNowOf([recorded("mcp-cmd-1", { connectionType: "command", openedBy: CHAT })], [], VAULTS)).toEqual([]);
    expect(ids(openNowOf([recorded("cmd", { connectionType: "command" })], [tab("cmd", { type: "command" })], VAULTS))).toEqual(["cmd"]);
  });

  it("leaves out tabs that are no session", () => {
    expect(openNowOf([], [tab("__home__", { type: "dashboard" }), tab("doc", { type: "document" })], VAULTS)).toEqual([]);
  });
});

describe("recentEntriesOf", () => {
  const row = (vaultId: string, entryId: string, minutes: number, lastOutcome: VaultRecentConnection["lastOutcome"] = "closed"): VaultRecentConnection => ({
    vaultId, entryId, protocol: "ssh", lastStartedAt: minutesAgo(minutes), lastEndedAt: null, lastDurationMs: null, lastOutcome, count: 1,
  });
  const names = (rows: readonly { entry: EntryMeta }[]) => rows.map((r) => r.entry.name);

  it("leaves out an open entry in its own vault only, though another vault has the same entry id", () => {
    const history = [row("L1", "web-01", 1, "open"), row("L2", "web-01", 2), row("L1", "dc", 3)];
    expect(names(recentEntriesOf(history, VAULTS, [{ vaultId: "L1", entryId: "web-01" }], true, 6))).toEqual(["lab web", "DC-01"]);
  });

  it("keeps the open ones when Open now is not on the page", () => {
    const rows = recentEntriesOf([row("L1", "web-01", 1, "open"), row("L1", "dc", 3)], VAULTS, [{ vaultId: "L1", entryId: "web-01" }], false, 6);
    expect(rows.map((r) => [r.entry.name, r.lastOutcome])).toEqual([["web-01", "open"], ["DC-01", "closed"]]);
  });

  it("still fills the card after open entries and entries that are gone were left out", () => {
    const many = Array.from({ length: 12 }, (_, i) => entry({ id: `e${i}`, name: `e${i}`, entry_type: "ssh" }));
    const history = [row("L1", "gone", 0), ...many.map((e, i) => row("L1", e.id, i + 1))];
    const open = many.slice(0, 4).map((e) => ({ vaultId: "L1", entryId: e.id }));
    expect(names(recentEntriesOf(history, [vault("L1", many)], open, true, 6))).toEqual(["e4", "e5", "e6", "e7", "e8", "e9"]);
  });

  it("does not call a session open that just ended, before the history says so", () => {
    expect(recentEntriesOf([row("L1", "dc", 1, "open")], VAULTS, [], true, 6)[0].lastOutcome).toBe("closed");
    expect(recentEntriesOf([row("L1", "dc", 1, "failed")], VAULTS, [], true, 6)[0].lastOutcome).toBe("failed");
  });
});
