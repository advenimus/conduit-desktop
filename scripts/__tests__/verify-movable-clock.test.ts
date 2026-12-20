// @vitest-environment node
import { describe, it, expect } from 'vitest';

interface MovableClock { advance(ms: number): number; offsetMs(): number }
const { installMovableClock, clockFromLaunchEnv } = (await import('../verify/lib/movable-clock.mjs' as string)) as {
  installMovableClock(target: { Date: DateConstructor }, opts?: { offsetMs?: number }): MovableClock;
  clockFromLaunchEnv(target: { Date: DateConstructor }, env: Record<string, string | undefined>): MovableClock | null;
};

// A realm of its own, so moving its clock leaves the test runner's Date alone.
function fakeRealm(realMs: number) {
  class RealmDate extends Date {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(realMs);
      else super(...(args as [number]));
    }
    static now() {
      return realMs;
    }
  }
  return { Date: RealmDate as unknown as DateConstructor };
}

const REAL = Date.UTC(2026, 11, 2, 12, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

describe('the movable clock of a test device', () => {
  it('reads the real time until it is moved', () => {
    const realm = fakeRealm(REAL);
    installMovableClock(realm);
    expect(realm.Date.now()).toBe(REAL);
    expect(new realm.Date().getTime()).toBe(REAL);
  });

  it('moves Date.now and new Date() forward by the same amount, and keeps the total offset', () => {
    const realm = fakeRealm(REAL);
    const clock = installMovableClock(realm);
    expect(clock.advance(30 * DAY)).toBe(30 * DAY);
    clock.advance(DAY);
    expect(clock.offsetMs()).toBe(31 * DAY);
    expect(realm.Date.now()).toBe(REAL + 31 * DAY);
    expect(new realm.Date().getTime()).toBe(REAL + 31 * DAY);
    expect(String(realm.Date())).toBe(new Date(REAL + 31 * DAY).toString());
  });

  it('starts at a given offset, so a relaunched device keeps the time it was moved to', () => {
    const realm = fakeRealm(REAL);
    installMovableClock(realm, { offsetMs: 29 * DAY });
    expect(realm.Date.now()).toBe(REAL + 29 * DAY);
  });

  it('leaves dates built from a value alone, and dates made anywhere still count as dates', () => {
    const realm = fakeRealm(REAL);
    const Before = realm.Date;
    const made = new Before(5);
    installMovableClock(realm).advance(DAY);
    expect(new realm.Date(1000).getTime()).toBe(1000);
    expect(realm.Date.UTC(2026, 0, 1)).toBe(Date.UTC(2026, 0, 1));
    expect(made instanceof realm.Date).toBe(true);
    expect(new realm.Date() instanceof Before).toBe(true);
    class Stamp extends realm.Date {}
    expect(new Stamp().getTime()).toBe(REAL + DAY);
  });

  it('refuses to move backwards or by something that is not a number of milliseconds', () => {
    const clock = installMovableClock(fakeRealm(REAL));
    expect(() => clock.advance(-1)).toThrow('advance needs a whole number of milliseconds, 0 or more');
    expect(() => clock.advance(1.5)).toThrow('advance needs a whole number of milliseconds, 0 or more');
    expect(() => installMovableClock(fakeRealm(REAL), { offsetMs: -5 })).toThrow('offsetMs must be a whole number of milliseconds, 0 or more');
  });
});

describe('the launch flag that installs the movable clock', () => {
  it('leaves the clock untouched when a device is launched without CV_CLOCK', () => {
    const realm = fakeRealm(REAL);
    const Before = realm.Date;
    expect(clockFromLaunchEnv(realm, {})).toBeNull();
    expect(realm.Date).toBe(Before);
  });

  it('installs it at the offset CV_CLOCK names', () => {
    const realm = fakeRealm(REAL);
    const clock = clockFromLaunchEnv(realm, { CV_CLOCK: String(2 * DAY) });
    expect(clock?.offsetMs()).toBe(2 * DAY);
    expect(realm.Date.now()).toBe(REAL + 2 * DAY);
  });

  it('refuses a CV_CLOCK that is not a number of milliseconds', () => {
    expect(() => clockFromLaunchEnv(fakeRealm(REAL), { CV_CLOCK: 'soon' })).toThrow('offsetMs must be a whole number of milliseconds, 0 or more');
  });
});
