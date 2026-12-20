import { describe, expect, it } from "vitest";
import { formatDate, formatDateTime } from "../format";

describe("written dates", () => {
  const noon = new Date(2026, 11, 10, 8, 8, 57);

  it("writes the month out, with the year and without seconds", () => {
    expect(formatDateTime(noon)).toMatch(/Dec/);
    expect(formatDateTime(noon)).toMatch(/2026/);
    expect(formatDateTime(noon)).not.toMatch(/:57/);
    expect(formatDateTime(noon)).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{4}/);
  });

  it("takes an ISO string or a number as well as a Date", () => {
    expect(formatDateTime(noon.toISOString())).toBe(formatDateTime(noon));
    expect(formatDateTime(noon.getTime())).toBe(formatDateTime(noon));
  });

  it("writes a date alone the same way", () => {
    expect(formatDate(noon)).toMatch(/Dec 10, 2026/);
  });
});
