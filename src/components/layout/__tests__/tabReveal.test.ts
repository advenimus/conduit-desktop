import { describe, expect, it } from "vitest";
import { offsetClearOfFades, peekingAtStart, revealOffset, roomAfter, shareRoom, START_PEEK_PX, type TabSpan } from "../tabReveal";

// Five 128px tabs 4px apart, after 4px of row padding. A scrolled row rests 24px before a tab's end: 108, 240, 372, 504.
const SPANS: TabSpan[] = Array.from({ length: 5 }, (_, i) => ({ start: 4 + i * 132, end: 132 + i * 132 }));
const row = (current: number, viewport = 300) => ({ current, viewport, inset: 4 });

describe("where a tab row rests", () => {
  it("stays put when the active tab is whole and the row rests at its start or a peek", () => {
    expect(revealOffset(SPANS, 1, row(0))).toBe(0);
    expect(revealOffset(SPANS, 2, row(108))).toBe(108);
  });

  it("shows the last 24px of the tab before the first whole one, so the start fade falls on a tab", () => {
    const offset = revealOffset(SPANS, 2, row(0));
    expect(SPANS[0].end - offset).toBe(START_PEEK_PX);
    expect(SPANS[1].start - offset).toBeGreaterThan(START_PEEK_PX);
  });

  it("moves a row that rests anywhere else to the nearest peek that keeps the active tab whole", () => {
    expect(revealOffset(SPANS, 2, row(49))).toBe(108);
    expect(revealOffset(SPANS, 1, row(100))).toBe(108);
  });

  it("brings a tab past the end into view", () => {
    expect(revealOffset(SPANS, 3, row(0))).toBe(240);
  });

  it("shows a tab wider than the row from its start", () => {
    expect(revealOffset(SPANS, 4, row(0, 100))).toBe(528);
    expect(revealOffset(SPANS, 0, row(300, 100))).toBe(0);
  });

  it("leaves the row alone with no active tab", () => {
    expect(revealOffset(SPANS, -1, row(77))).toBe(77);
  });
});

describe("the room after the last tab", () => {
  it("is what a rest needs past the row's own end, so the track can end with the last tab", () => {
    // The row scrolls at most to 364 by itself; the nearest rest that shows the last tab is 372.
    expect(revealOffset(SPANS, 4, row(0))).toBe(372);
    expect(roomAfter(SPANS, 372, row(0))).toBe(8);
  });

  it("goes as the row is scrolled back", () => {
    expect(roomAfter(SPANS, 368, row(0))).toBe(4);
    expect(roomAfter(SPANS, 364, row(0))).toBe(0);
    expect(roomAfter(SPANS, 0, row(0))).toBe(0);
  });

  it("is never added when every tab fits, also when rounding makes them miss by a hair", () => {
    // Home, Chat, web-01 and a short name: 371.16px of tabs in a row that reads 371.
    const tight: TabSpan[] = [{ start: 3, end: 80 }, { start: 82, end: 160 }, { start: 162, end: 280 }, { start: 282, end: 368.16 }];
    for (const viewport of [371, 371.16, 900]) {
      const at = { current: 0, viewport, inset: 3 };
      expect(revealOffset(tight, 3, at)).toBe(0);
      expect(roomAfter(tight, 0, at)).toBe(0);
    }
    expect(revealOffset(tight, 3, { current: 56, viewport: 600, inset: 3 })).toBe(0);
  });
});

describe("the names that are cut", () => {
  it("share the empty room, each no more than it lacks", () => {
    expect(shareRoom([0, 18], 100)).toEqual([0, 18]);
    expect(shareRoom([0, 40, 10, 60], 50)).toEqual([0, 20, 10, 20]);
    expect(shareRoom([30, 30], 0)).toEqual([0, 0]);
    expect(shareRoom([], 40)).toEqual([]);
  });
});

describe("a tab the keyboard goes to", () => {
  it("comes clear of the 16px fade at either end, by the shortest way", () => {
    expect(offsetClearOfFades(SPANS, 2, row(0))).toBe(396 + 16 - 300);
    expect(offsetClearOfFades(SPANS, 1, row(200))).toBe(136 - 16);
    expect(offsetClearOfFades(SPANS, 1, row(100))).toBe(100);
  });

  it("scrolls no further than the row's own ends", () => {
    expect(offsetClearOfFades(SPANS, 0, row(100))).toBe(0);
    expect(offsetClearOfFades(SPANS, 4, row(0))).toBe(364);
    expect(offsetClearOfFades(SPANS, 4, row(372))).toBe(372);
  });
});

describe("tabs the row's start edge leaves mostly hidden", () => {
  it("marks the tab whose tail peeks at a rest, and no other", () => {
    expect(peekingAtStart(SPANS, 108)).toEqual([true, false, false, false, false]);
    expect(peekingAtStart(SPANS, 240)).toEqual([false, true, false, false, false]);
  });

  it("leaves a tab with half or more showing as it is", () => {
    expect(peekingAtStart(SPANS, 60)).toEqual([false, false, false, false, false]);
    expect(peekingAtStart(SPANS, 69)).toEqual([true, false, false, false, false]);
  });

  it("marks nothing at the row's start or between tabs", () => {
    expect(peekingAtStart(SPANS, 0)).toEqual([false, false, false, false, false]);
    expect(peekingAtStart(SPANS, 133)).toEqual([false, false, false, false, false]);
  });
});
