import { describe, expect, it } from "vitest";
import { childEdges } from "../LayoutRenderer";

describe("childEdges", () => {
  const window = { top: true, left: true, right: true };

  it("side by side: both keep the top, the first keeps the left, the second the right", () => {
    expect(childEdges("horizontal", window)).toEqual([
      { top: true, left: true, right: false },
      { top: true, left: false, right: true },
    ]);
  });

  it("stacked: both keep the left and right, only the first keeps the top", () => {
    expect(childEdges("vertical", window)).toEqual([window, { top: false, left: true, right: true }]);
  });

  it("never gives a child an edge its parent lacks", () => {
    const none = { top: false, left: false, right: false };
    expect(childEdges("horizontal", none)).toEqual([none, none]);
    expect(childEdges("vertical", none)).toEqual([none, none]);
  });
});
