import { afterEach, describe, expect, it } from "vitest";
import { groupChats, whenLabel, type ChatListEntry } from "../chatGroups";

// Local time, so day boundaries follow the computer's clock as the list does.
const NOW = new Date(2026, 11, 3, 15, 30).getTime();
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0).getTime();

function chat(id: string, updatedAt: number, more: Partial<ChatListEntry> = {}): ChatListEntry {
  return { id, kind: "native", provider: "claude", title: id, updatedAt, pinned: false, archived: false, activity: "idle", ...more };
}

const layout = (entries: ChatListEntry[]) => groupChats(entries, NOW).map((g) => [g.id, g.chats.map((c) => c.id)]);

describe("the chat list groups", () => {
  it("puts each finished chat under Today, Yesterday or Earlier by its last activity, newest first", () => {
    const entries = [
      chat("last-week", new Date(2026, 10, 26, 9, 0).getTime()),
      chat("this-morning", at(3, 0)),
      chat("late-yesterday", at(2, 23)),
      chat("just-now", at(3, 15)),
      chat("early-yesterday", at(2, 0)),
      chat("two-days-ago", at(1, 23)),
    ];
    expect(layout(entries)).toEqual([
      ["today", ["just-now", "this-morning"]],
      ["yesterday", ["late-yesterday", "early-yesterday"]],
      ["earlier", ["two-days-ago", "last-week"]],
    ]);
  });

  it("puts Working now first: chats that need the user, then running, then paused", () => {
    const entries = [
      chat("done", at(3, 14)),
      chat("paused", at(3, 13), { activity: "paused" }),
      chat("running", at(1, 9), { activity: "running" }),
      chat("needs", at(3, 8), { activity: "needs_you" }),
      chat("terminal", at(3, 12), { kind: "terminal", activity: "running" }),
    ];
    expect(layout(entries)).toEqual([
      ["working", ["needs", "terminal", "running", "paused"]],
      ["today", ["done"]],
    ]);
  });

  it("moves a pinned chat to Pinned, above the days, and back to its day when unpinned", () => {
    const entries = [chat("a", at(3, 10)), chat("b", at(1, 10), { pinned: true })];
    expect(layout(entries)).toEqual([
      ["pinned", ["b"]],
      ["today", ["a"]],
    ]);
    expect(layout([entries[0], { ...entries[1], pinned: false }])).toEqual([
      ["today", ["a"]],
      ["earlier", ["b"]],
    ]);
  });

  it("keeps a pinned chat that is working in Working now", () => {
    expect(layout([chat("a", at(3, 10), { pinned: true, activity: "running" })])).toEqual([["working", ["a"]]]);
  });

  it("moves an archived chat to Archived, last, even when pinned", () => {
    const entries = [chat("a", at(3, 10), { archived: true, pinned: true }), chat("b", at(2, 10))];
    expect(layout(entries)).toEqual([
      ["yesterday", ["b"]],
      ["archived", ["a"]],
    ]);
  });

  it("names each group as the list shows it", () => {
    const entries = [
      chat("w", at(3, 10), { activity: "running" }),
      chat("p", at(3, 10), { pinned: true }),
      chat("t", at(3, 10)),
      chat("y", at(2, 10)),
      chat("e", at(1, 10)),
      chat("x", at(1, 10), { archived: true }),
    ];
    expect(groupChats(entries, NOW).map((g) => g.label)).toEqual(["Working now", "Pinned", "Today", "Yesterday", "Earlier", "Archived"]);
  });
});

describe("the day the clocks go forward", () => {
  const zone = process.env.TZ;
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it("puts a chat from the day before yesterday under Earlier, though yesterday had 23 hours", () => {
    process.env.TZ = "America/Toronto";
    const monday = new Date(2026, 2, 9, 12, 0).getTime();
    const lateSaturday = new Date(2026, 2, 7, 23, 30).getTime();
    const sunday = new Date(2026, 2, 8, 9, 0).getTime();
    const groups = groupChats([chat("saturday", lateSaturday), chat("sunday", sunday)], monday).map((g) => [g.id, g.chats.map((c) => c.id)]);
    expect(groups).toEqual([
      ["yesterday", ["sunday"]],
      ["earlier", ["saturday"]],
    ]);
    expect(whenLabel(lateSaturday, monday)).not.toBe("Yesterday");
  });
});
