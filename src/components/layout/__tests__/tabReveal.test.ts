import { describe, expect, it } from "vitest";
import { revealOffset, type TabSpan } from "../tabReveal";

// Five 128px tabs 4px apart, after 4px of row padding.
const SPANS: TabSpan[] = Array.from({ length: 5 }, (_, i) => ({ start: 4 + i * 132, end: 132 + i * 132 }));
const row = (current: number, viewport = 300) => ({ current, viewport, max: 664 - viewport, inset: 4 });

describe("where a tab row rests", () => {
  it("stays put when the active tab is whole and the row starts between tabs", () => {
    expect(revealOffset(SPANS, 1, row(0))).toEqual({ offset: 0, extra: 0 });
    expect(revealOffset(SPANS, 2, row(132))).toEqual({ offset: 132, extra: 0 });
  });

  it("moves a row that starts inside a tab to the nearest tab edge that keeps the active tab whole", () => {
    expect(revealOffset(SPANS, 2, row(49))).toEqual({ offset: 132, extra: 0 });
    expect(revealOffset(SPANS, 1, row(100))).toEqual({ offset: 132, extra: 0 });
  });

  it("brings a tab past the end into view with its row starting on a tab edge", () => {
    expect(revealOffset(SPANS, 3, row(0))).toEqual({ offset: 264, extra: 0 });
  });

  it("adds room after the last tab rather than cutting the first visible one", () => {
    // The row scrolls at most to 364, inside the third tab; it rests at the fourth tab's edge instead.
    expect(revealOffset(SPANS, 4, row(0))).toEqual({ offset: 396, extra: 32 });
  });

  it("shows a tab wider than the row from its start", () => {
    expect(revealOffset(SPANS, 4, row(0, 100))).toEqual({ offset: 528, extra: 0 });
    expect(revealOffset(SPANS, 0, row(300, 100))).toEqual({ offset: 0, extra: 0 });
  });

  it("leaves the row alone with no active tab", () => {
    expect(revealOffset(SPANS, -1, row(77))).toEqual({ offset: 77, extra: 0 });
  });
});
