import { describe, expect, it } from "vitest";
import { peekingAtStart, revealOffset, START_PEEK_PX, type TabSpan } from "../tabReveal";

// Five 128px tabs 4px apart, after 4px of row padding. A scrolled row rests 24px before a tab's end: 108, 240, 372, 504.
const SPANS: TabSpan[] = Array.from({ length: 5 }, (_, i) => ({ start: 4 + i * 132, end: 132 + i * 132 }));
const row = (current: number, viewport = 300) => ({ current, viewport, max: 664 - viewport, inset: 4 });

describe("where a tab row rests", () => {
  it("stays put when the active tab is whole and the row rests at its start or a peek", () => {
    expect(revealOffset(SPANS, 1, row(0))).toEqual({ offset: 0, extra: 0 });
    expect(revealOffset(SPANS, 2, row(108))).toEqual({ offset: 108, extra: 0 });
  });

  it("shows the last 24px of the tab before the first whole one, so the start fade falls on a tab", () => {
    const { offset } = revealOffset(SPANS, 2, row(0));
    expect(SPANS[0].end - offset).toBe(START_PEEK_PX);
    expect(SPANS[1].start - offset).toBeGreaterThan(START_PEEK_PX);
  });

  it("moves a row that rests anywhere else to the nearest peek that keeps the active tab whole", () => {
    expect(revealOffset(SPANS, 2, row(49))).toEqual({ offset: 108, extra: 0 });
    expect(revealOffset(SPANS, 1, row(100))).toEqual({ offset: 108, extra: 0 });
  });

  it("brings a tab past the end into view", () => {
    expect(revealOffset(SPANS, 3, row(0))).toEqual({ offset: 240, extra: 0 });
  });

  it("adds room after the last tab rather than resting elsewhere", () => {
    // The row scrolls at most to 364; the nearest peek is 372, so 8px are added after the last tab.
    expect(revealOffset(SPANS, 4, row(0))).toEqual({ offset: 372, extra: 8 });
  });

  it("shows a tab wider than the row from its start", () => {
    expect(revealOffset(SPANS, 4, row(0, 100))).toEqual({ offset: 528, extra: 0 });
    expect(revealOffset(SPANS, 0, row(300, 100))).toEqual({ offset: 0, extra: 0 });
  });

  it("leaves the row alone with no active tab", () => {
    expect(revealOffset(SPANS, -1, row(77))).toEqual({ offset: 77, extra: 0 });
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
