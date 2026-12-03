import { afterAll, describe, expect, it } from "vitest";
import { nextRunLabel, timingLabel, waitingLabel } from "../scheduleLabels";

const zoneBefore = process.env.TZ;
process.env.TZ = "America/Toronto";
afterAll(() => {
  if (zoneBefore === undefined) delete process.env.TZ;
  else process.env.TZ = zoneBefore;
});

const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

describe("timingLabel", () => {
  it("says when each kind of timing runs", () => {
    expect(timingLabel({ kind: "daily", hour: 9, minute: 0 })).toBe("Every day at 9:00 AM");
    expect(timingLabel({ kind: "weekly", weekday: 3, hour: 7, minute: 30 })).toBe("Every Wednesday at 7:30 AM");
    expect(timingLabel({ kind: "monthly", day: 1, hour: 20, minute: 5 })).toBe("Day 1 of each month at 8:05 PM");
    expect(timingLabel({ kind: "monthly", day: 31, hour: 8, minute: 0 })).toBe("Day 31 of each month (or its last day) at 8:00 AM");
    expect(timingLabel({ kind: "hours", every: 1, from: 0 })).toBe("Every hour");
    expect(timingLabel({ kind: "hours", every: 6, from: 0 })).toBe("Every 6 hours");
  });
});

describe("nextRunLabel", () => {
  const now = at(2026, 12, 3, 8);
  it("says the next run as today, tomorrow or a date", () => {
    expect(nextRunLabel(at(2026, 12, 3, 9), now)).toBe("Next run today at 9:00 AM");
    expect(nextRunLabel(at(2026, 12, 4, 9), now)).toBe("Next run tomorrow at 9:00 AM");
    expect(nextRunLabel(at(2026, 12, 9, 7, 30), now)).toBe("Next run Dec 9 at 7:30 AM");
  });

  it("says Paused when there is no next run", () => {
    expect(nextRunLabel(null, now)).toBe("Paused");
  });
});

describe("waitingLabel", () => {
  it("says what a due run waits for", () => {
    expect(waitingLabel({ on: "vaults", vaults: [{ id: "a", name: "Home" }, { id: "b", name: "Office" }] })).toBe("A run waits for Home, Office to open");
    expect(waitingLabel({ on: "any_vault" })).toBe("A run waits for a vault to open");
    expect(waitingLabel({ on: "previous_run", chatId: "c" })).toBe("A run waits for the last run to finish");
    expect(waitingLabel({ on: "plan" })).toBe("Runs on Pro and Team");
  });
});
