import { describe, expect, it } from "vitest";
import { fadeMask, overflowEdges } from "../useOverflowFade";

describe("the tab row's overflow fade", () => {
  it("fades nothing when every tab fits", () => {
    expect(overflowEdges({ scrollLeft: 0, scrollWidth: 400, clientWidth: 400 })).toEqual({ start: false, end: false });
    expect(fadeMask({ start: false, end: false })).toBeUndefined();
  });

  it("fades the end while more tabs wait to the right, and the start once the row is scrolled", () => {
    expect(overflowEdges({ scrollLeft: 0, scrollWidth: 600, clientWidth: 400 })).toEqual({ start: false, end: true });
    expect(overflowEdges({ scrollLeft: 100, scrollWidth: 600, clientWidth: 400 })).toEqual({ start: true, end: true });
    expect(overflowEdges({ scrollLeft: 200, scrollWidth: 600, clientWidth: 400 })).toEqual({ start: true, end: false });
  });

  it("draws a 16px fade on the overflowing edges only", () => {
    expect(fadeMask({ start: true, end: false })).toBe("linear-gradient(to right, transparent, #000 16px, #000)");
    expect(fadeMask({ start: false, end: true })).toBe("linear-gradient(to right, #000, #000, #000 calc(100% - 16px), transparent)");
    expect(fadeMask({ start: true, end: true })).toBe("linear-gradient(to right, transparent, #000 16px, #000 calc(100% - 16px), transparent)");
  });
});
