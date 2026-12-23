import { describe, expect, it } from "vitest";
import type { ChatListEntry } from "../chatGroups";
import { chatsInListOrder, neighbourChat } from "../chatCycle";

const NOW = new Date("2026-12-11T12:00:00").getTime();
const HOUR = 3_600_000;

function entry(id: string, over: Partial<ChatListEntry> = {}): ChatListEntry {
  return { id, kind: "native", provider: "claude", title: id, updatedAt: NOW - HOUR, pinned: false, archived: false, activity: "idle", ...over };
}

describe("the order the chats are walked in", () => {
  it("follows the list: working now, pinned, today, then earlier, newest first, without the archived ones", () => {
    const order = chatsInListOrder(
      [
        entry("old", { updatedAt: NOW - 5 * 24 * HOUR }),
        entry("today", { updatedAt: NOW - 2 * HOUR }),
        entry("pinned", { pinned: true }),
        entry("busy", { activity: "running" }),
        entry("away", { archived: true }),
      ],
      NOW,
    );
    expect(order.map((e) => e.id)).toEqual(["busy", "pinned", "today", "old"]);
  });
});

describe("the chat a step away", () => {
  const order = [entry("a"), entry("b"), entry("c")];

  it("moves down and up the list", () => {
    expect(neighbourChat(order, "a", 1)?.id).toBe("b");
    expect(neighbourChat(order, "c", -1)?.id).toBe("b");
  });

  it("wraps at both ends", () => {
    expect(neighbourChat(order, "c", 1)?.id).toBe("a");
    expect(neighbourChat(order, "a", -1)?.id).toBe("c");
  });

  it("starts at the top going down and at the bottom going up when no chat of the list is open", () => {
    expect(neighbourChat(order, null, 1)?.id).toBe("a");
    expect(neighbourChat(order, "gone", -1)?.id).toBe("c");
  });

  it("is none when there are no chats", () => {
    expect(neighbourChat([], "a", 1)).toBeNull();
  });
});
