import { describe, expect, it } from "vitest";
import { mergeLearnings } from "../learnings";

const article = (key: string, at: string) => ({ key, at });
const memory = (key: string, at: string) => ({ key, at });

describe("mergeLearnings", () => {
  it("mixes knowledge edits and memory changes, newest first, and cuts to the limit", () => {
    const rows = mergeLearnings(
      [article("a1", "2026-12-12T10:00:00Z"), article("a2", "2026-12-12T08:00:00Z")],
      [memory("m1", "2026-12-12T09:00:00Z"), memory("m2", "2026-12-12T11:00:00Z")],
      3,
    );
    expect(rows.map((r) => [r.kind, r.item.key])).toEqual([["memory", "m2"], ["article", "a1"], ["memory", "m1"]]);
  });

  it("puts a knowledge edit before a memory that changed at the same moment", () => {
    const rows = mergeLearnings([article("a", "2026-12-12T10:00:00Z")], [memory("m", "2026-12-12T10:00:00Z")], 5);
    expect(rows.map((r) => r.kind)).toEqual(["article", "memory"]);
  });

  it("lists only memories when there are no knowledge edits, and nothing when there is neither", () => {
    expect(mergeLearnings([], [memory("m", "2026-12-12T10:00:00Z")], 5)).toHaveLength(1);
    expect(mergeLearnings([], [], 5)).toEqual([]);
  });
});
