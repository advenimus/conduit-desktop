import { describe, expect, it } from "vitest";
import { firstRunScreensApply } from "../firstRunGate";

describe("when onboarding and What's New may open", () => {
  it("applies to a signed-in account", () => {
    expect(firstRunScreensApply(true, "authenticated")).toBe(true);
  });

  it("applies in local mode, where there is no account", () => {
    expect(firstRunScreensApply(false, "local")).toBe(true);
  });

  it("waits while the account state is not settled, or the account is offline", () => {
    expect(firstRunScreensApply(false, null)).toBe(false);
    expect(firstRunScreensApply(false, "authenticated")).toBe(false);
    expect(firstRunScreensApply(false, "cached")).toBe(false);
  });
});
