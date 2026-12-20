import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { latestDue, nextRunAfter, readTiming, type ScheduleTiming } from '../schedule-timing.js';

// Worked examples in one zone with daylight saving time: 2026-03-08 springs forward at 2:00, 2026-11-01 falls back at 2:00.
const ZONE = 'America/Toronto';
let zoneBefore: string | undefined;
beforeAll(() => {
  zoneBefore = process.env.TZ;
  process.env.TZ = ZONE;
});
afterAll(() => {
  if (zoneBefore === undefined) delete process.env.TZ;
  else process.env.TZ = zoneBefore;
});

/** A local wall-clock time in the test zone. */
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const HOUR = 60 * 60 * 1000;

const daily9: ScheduleTiming = { kind: 'daily', hour: 9, minute: 0 };

describe('nextRunAfter', () => {
  it('runs a daily schedule at its time today, or tomorrow once that time passed', () => {
    expect(nextRunAfter(daily9, at(2026, 12, 3, 8, 59))).toBe(at(2026, 12, 3, 9, 0));
    expect(nextRunAfter(daily9, at(2026, 12, 3, 9, 0))).toBe(at(2026, 12, 4, 9, 0));
    expect(nextRunAfter(daily9, at(2026, 12, 31, 10, 0))).toBe(at(2027, 1, 1, 9, 0));
  });

  it('runs a weekly schedule on its weekday', () => {
    // 2026-12-03 is a Thursday; Monday is 1.
    const monday = { kind: 'weekly', weekday: 1, hour: 7, minute: 30 } as const;
    expect(nextRunAfter(monday, at(2026, 12, 3, 12))).toBe(at(2026, 12, 7, 7, 30));
    expect(nextRunAfter(monday, at(2026, 12, 7, 7, 29))).toBe(at(2026, 12, 7, 7, 30));
    expect(nextRunAfter(monday, at(2026, 12, 7, 7, 30))).toBe(at(2026, 12, 14, 7, 30));
  });

  it('runs a monthly schedule on its day, or on the last day of a shorter month', () => {
    const first = { kind: 'monthly', day: 1, hour: 8, minute: 0 } as const;
    expect(nextRunAfter(first, at(2026, 12, 3))).toBe(at(2027, 1, 1, 8, 0));
    const thirtyFirst = { kind: 'monthly', day: 31, hour: 8, minute: 0 } as const;
    expect(nextRunAfter(thirtyFirst, at(2027, 1, 31, 9))).toBe(at(2027, 2, 28, 8, 0));
    expect(nextRunAfter(thirtyFirst, at(2027, 2, 28, 9))).toBe(at(2027, 3, 31, 8, 0));
    expect(nextRunAfter(thirtyFirst, at(2028, 2, 1))).toBe(at(2028, 2, 29, 8, 0));
  });

  it('runs every so many hours from when the schedule started, whatever the wall clock does', () => {
    const every6 = { kind: 'hours', every: 6, from: at(2026, 3, 7, 23, 0) } as const;
    expect(nextRunAfter(every6, at(2026, 3, 7, 23, 0))).toBe(at(2026, 3, 7, 23, 0) + 6 * HOUR);
    // Across the spring change the run is 6 real hours later: 6:00 on the clock, not 5:00.
    expect(nextRunAfter(every6, at(2026, 3, 8, 1, 0))).toBe(at(2026, 3, 8, 6, 0));
    expect(nextRunAfter(every6, at(2026, 3, 7, 20, 0))).toBe(at(2026, 3, 7, 23, 0));
  });

  it('keeps a daily time on the wall clock across daylight saving changes', () => {
    expect(nextRunAfter(daily9, at(2026, 3, 7, 10))).toBe(at(2026, 3, 8, 9, 0));
    expect(at(2026, 3, 8, 9, 0) - at(2026, 3, 7, 9, 0)).toBe(23 * HOUR);
    expect(nextRunAfter(daily9, at(2026, 10, 31, 10))).toBe(at(2026, 11, 1, 9, 0));
  });

  it('runs a time skipped by the spring change once, an hour later on the clock', () => {
    const twoThirty = { kind: 'daily', hour: 2, minute: 30 } as const;
    const ran = nextRunAfter(twoThirty, at(2026, 3, 7, 12));
    expect(new Date(ran).getHours()).toBe(3);
    expect(nextRunAfter(twoThirty, ran)).toBe(at(2026, 3, 9, 2, 30));
  });

  it('runs a time the autumn change repeats only once', () => {
    const oneThirty = { kind: 'daily', hour: 1, minute: 30 } as const;
    const ran = nextRunAfter(oneThirty, at(2026, 10, 31, 12));
    expect(nextRunAfter(oneThirty, ran)).toBe(at(2026, 11, 2, 1, 30));
  });
});

describe('latestDue', () => {
  it('is the run time that passed since the last run', () => {
    expect(latestDue(daily9, at(2026, 12, 2, 9), at(2026, 12, 3, 9, 1))).toBe(at(2026, 12, 3, 9, 0));
    expect(latestDue(daily9, at(2026, 12, 2, 9), at(2026, 12, 3, 9, 0))).toBe(at(2026, 12, 3, 9, 0));
  });

  it('is null while no run time passed since the last run', () => {
    expect(latestDue(daily9, at(2026, 12, 3, 9), at(2026, 12, 3, 20))).toBeNull();
    expect(latestDue(daily9, at(2026, 12, 3, 9), at(2026, 12, 4, 8, 59))).toBeNull();
  });

  it('is only the newest of several run times that passed, so missed runs never pile up', () => {
    expect(latestDue(daily9, at(2026, 12, 1, 9), at(2026, 12, 5, 12))).toBe(at(2026, 12, 5, 9, 0));
    const every6 = { kind: 'hours', every: 6, from: at(2026, 12, 1, 0) } as const;
    expect(latestDue(every6, at(2026, 12, 1, 0), at(2026, 12, 2, 7))).toBe(at(2026, 12, 2, 6));
  });

  it('finds weekly and monthly run times that passed', () => {
    const monday = { kind: 'weekly', weekday: 1, hour: 7, minute: 30 } as const;
    expect(latestDue(monday, at(2026, 11, 30, 7, 30), at(2026, 12, 7, 8))).toBe(at(2026, 12, 7, 7, 30));
    expect(latestDue(monday, at(2026, 11, 30, 7, 30), at(2026, 12, 7, 7))).toBeNull();
    const thirtyFirst = { kind: 'monthly', day: 31, hour: 8, minute: 0 } as const;
    expect(latestDue(thirtyFirst, at(2027, 1, 31, 8), at(2027, 3, 1))).toBe(at(2027, 2, 28, 8));
    expect(latestDue(thirtyFirst, at(2027, 1, 31, 8), at(2027, 2, 28, 7, 59))).toBeNull();
  });

  it('never gives a time before an every-so-many-hours schedule started', () => {
    const every6 = { kind: 'hours', every: 6, from: at(2026, 12, 1, 0) } as const;
    expect(latestDue(every6, at(2026, 11, 1), at(2026, 11, 30, 23))).toBeNull();
    expect(latestDue(every6, at(2026, 11, 1), at(2026, 12, 1, 0))).toBe(at(2026, 12, 1, 0));
  });
});

describe('readTiming', () => {
  it('reads each kind of timing', () => {
    expect(readTiming({ kind: 'daily', hour: 9, minute: 0 })).toEqual(daily9);
    expect(readTiming({ kind: 'weekly', weekday: 6, hour: 23, minute: 59 })).toEqual({ kind: 'weekly', weekday: 6, hour: 23, minute: 59 });
    expect(readTiming({ kind: 'monthly', day: 31, hour: 0, minute: 0 })).toEqual({ kind: 'monthly', day: 31, hour: 0, minute: 0 });
    expect(readTiming({ kind: 'hours', every: 24, from: 5 })).toEqual({ kind: 'hours', every: 24, from: 5 });
  });

  it('keeps only the fields of the timing', () => {
    expect(readTiming({ kind: 'daily', hour: 9, minute: 0, weekday: 3 })).toEqual(daily9);
  });

  it.each([
    null,
    'daily',
    { kind: 'yearly', hour: 9, minute: 0 },
    { kind: 'daily', hour: 24, minute: 0 },
    { kind: 'daily', hour: -1, minute: 0 },
    { kind: 'daily', hour: 9, minute: 60 },
    { kind: 'daily', hour: 9.5, minute: 0 },
    { kind: 'daily', hour: '9', minute: 0 },
    { kind: 'weekly', weekday: 7, hour: 9, minute: 0 },
    { kind: 'weekly', weekday: -1, hour: 9, minute: 0 },
    { kind: 'monthly', day: 0, hour: 9, minute: 0 },
    { kind: 'monthly', day: 32, hour: 9, minute: 0 },
    { kind: 'hours', every: 0, from: 5 },
    { kind: 'hours', every: 25, from: 5 },
    { kind: 'hours', every: 1.5, from: 5 },
    { kind: 'hours', every: 6, from: -1 },
    { kind: 'hours', every: 6, from: 1.5 },
    { kind: 'hours', every: 6 },
  ])('refuses %j', (raw) => {
    expect(readTiming(raw)).toBeNull();
  });

  it('takes the edges of each range', () => {
    expect(readTiming({ kind: 'daily', hour: 0, minute: 0 })).not.toBeNull();
    expect(readTiming({ kind: 'daily', hour: 23, minute: 59 })).not.toBeNull();
    expect(readTiming({ kind: 'weekly', weekday: 0, hour: 0, minute: 0 })).not.toBeNull();
    expect(readTiming({ kind: 'monthly', day: 1, hour: 0, minute: 0 })).not.toBeNull();
    expect(readTiming({ kind: 'hours', every: 1, from: 0 })).not.toBeNull();
  });
});
