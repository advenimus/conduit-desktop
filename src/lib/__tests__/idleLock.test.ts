import { describe, it, expect } from "vitest";
import { idleLockOptions, normalizeIdleMinutes } from "../idleLock";

describe("idle lock options", () => {
  it("lists no Custom entry for a menu value, and Off for anything the main process ignores", () => {
    for (const v of [0, -5, 2.5, "10", null, undefined]) expect(normalizeIdleMinutes(v)).toBe(0);
    expect(normalizeIdleMinutes(7)).toBe(7);
    expect(idleLockOptions(30).some((o) => o.label.startsWith("Custom"))).toBe(false);
  });

  it("adds a stored value the menu does not list as Custom, in order", () => {
    expect(idleLockOptions(90).map((o) => o.minutes)).toEqual([0, 5, 15, 30, 60, 90]);
    expect(idleLockOptions(10).map((o) => o.minutes)).toEqual([0, 5, 10, 15, 30, 60]);
    expect(idleLockOptions(7).find((o) => o.minutes === 7)?.label).toBe("Custom (7 min)");
  });
});
