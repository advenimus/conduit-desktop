import { describe, expect, it } from "vitest";
import { compactTags, NAME_MIN_PX } from "../useCompactTags";

describe("compactTags", () => {
  it("keeps the words while the name fits beside them", () => {
    expect(compactTags({ nameRoom: 70, tagsNow: 180, tagsFull: 180, nameWidth: 60 })).toBe(false);
  });

  it("keeps the words while a long name still keeps its minimum", () => {
    expect(compactTags({ nameRoom: NAME_MIN_PX, tagsNow: 180, tagsFull: 180, nameWidth: 400 })).toBe(false);
  });

  it("drops the words when a long name would keep less than its minimum", () => {
    expect(compactTags({ nameRoom: NAME_MIN_PX - 1, tagsNow: 180, tagsFull: 180, nameWidth: 400 })).toBe(true);
  });

  it("drops the words when a short name would be cut by them", () => {
    expect(compactTags({ nameRoom: 50, tagsNow: 180, tagsFull: 180, nameWidth: 60 })).toBe(true);
  });

  it("answers the same once compact, judging the room the words would take back", () => {
    // Compact tags are 140px narrower, so the name has 140px more than it would with the words.
    expect(compactTags({ nameRoom: 50 + 140, tagsNow: 40, tagsFull: 180, nameWidth: 60 })).toBe(true);
    expect(compactTags({ nameRoom: 70 + 140, tagsNow: 40, tagsFull: 180, nameWidth: 60 })).toBe(false);
  });
});
