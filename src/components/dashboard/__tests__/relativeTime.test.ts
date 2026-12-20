import { describe, expect, it } from "vitest";
import { formatRelativeTime, formatRelativeTimeInSentence } from "../relativeTime";

const NOW = Date.parse("2026-12-15T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const DAY = 86_400_000;

describe("relative time", () => {
  it("starts a standalone time with a capital", () => {
    expect(formatRelativeTime(ago(10_000), NOW)).toBe("Just now");
    expect(formatRelativeTime(ago(DAY + MIN), NOW)).toBe("Yesterday");
    expect(formatRelativeTime(ago(5 * MIN), NOW)).toBe("5m ago");
  });

  it("is lower case inside a sentence, and a date reads 'on <date>'", () => {
    expect(formatRelativeTimeInSentence(ago(10_000), NOW)).toBe("just now");
    expect(formatRelativeTimeInSentence(ago(DAY + MIN), NOW)).toBe("yesterday");
    expect(formatRelativeTimeInSentence(ago(3 * 60 * MIN), NOW)).toBe("3h ago");
    const old = ago(60 * DAY);
    expect(formatRelativeTimeInSentence(old, NOW)).toBe(`on ${new Date(old).toLocaleDateString()}`);
  });
});
