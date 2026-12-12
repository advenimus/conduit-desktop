import { describe, expect, it } from "vitest";
import { scheduledRuns } from "../scheduledRuns";
import type { ChatListItem } from "../../stores/chatListStore";

const SCHEDULE = "f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11";

function item(chatId: string, createdAt: number, more: Partial<ChatListItem> = {}): ChatListItem {
  return { chatId, provider: "claude", title: chatId, createdAt, updatedAt: createdAt, pinned: false, archived: false, live: false, running: false, paused: false, scheduleId: SCHEDULE, ...more };
}

describe("the runs of a scheduled chat", () => {
  it("lists only its runs, newest started first, archived ones too", () => {
    const items = [item("b", 2), item("mine", 9, { scheduleId: null }), item("c", 3, { archived: true }), item("a", 1), item("x", 5, { scheduleId: "other" })];
    expect(scheduledRuns(items, SCHEDULE, new Map(), new Set()).map((r) => r.chatId)).toEqual(["c", "b", "a"]);
  });

  it("says how each went: a question waiting first, then running here or in the list, stopped, failed, else done", () => {
    const items = [
      item("asks", 6, { running: true }),
      item("here", 5),
      item("listed", 4, { running: true }),
      item("stopped", 3, { paused: true, failed: true }),
      item("failed", 2, { failed: true }),
      item("done", 1, { ranLate: true }),
    ];
    const runs = scheduledRuns(items, SCHEDULE, new Map([["here", true]]), new Set(["asks"]));
    expect(runs.map((r) => [r.chatId, r.result, r.ranLate])).toEqual([
      ["asks", "needs_you", false],
      ["here", "running", false],
      ["listed", "running", false],
      ["stopped", "paused", false],
      ["failed", "failed", false],
      ["done", "done", true],
    ]);
  });
});
