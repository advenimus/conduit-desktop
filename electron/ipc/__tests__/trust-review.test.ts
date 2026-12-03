// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startTrustReview, TRUST_REVIEW_EVERY_MS } from '../trust-review.js';
import { reviewTrust, type TrustRecord } from '../vault-trust-rules.js';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const GRANTED = Date.UTC(2026, 11, 3, 9, 0, 0);

let records: TrustRecord[];
let resume: (() => void)[];
let accountChange: (() => void)[];
let stop: () => void;

function start(): void {
  stop = startTrustReview({
    review: () => {
      reviewTrust({ read: () => records, write: (next) => (records = [...next]) }, { now: Date.now(), accountId: 'user-a', teamTrustAllowed: () => false });
    },
    onResume: (cb) => {
      resume.push(cb);
      return () => (resume = resume.filter((f) => f !== cb));
    },
    onAccountChange: (cb) => {
      accountChange.push(cb);
      return () => (accountChange = accountChange.filter((f) => f !== cb));
    },
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(GRANTED);
  records = [{ vaultId: 'lin-1', kind: 'personal', path: '/v/home.conduit', grantedAt: GRANTED, accountId: 'user-a', usedAt: null }];
  resume = [];
  accountChange = [];
});

afterEach(() => {
  stop?.();
  vi.useRealTimers();
});

describe('reviewing trust while the app runs (fake clock)', () => {
  it('keeps trust through 29 days unused and ends it within the hour after 30', () => {
    start();
    vi.advanceTimersByTime(29 * DAY);
    expect(records).toHaveLength(1);
    vi.advanceTimersByTime(DAY - HOUR);
    expect(records).toHaveLength(1);
    vi.advanceTimersByTime(TRUST_REVIEW_EVERY_MS);
    expect(records).toEqual([]);
  });

  it('counts a sleep gap: no timer runs while the computer sleeps, and waking ends trust at once', () => {
    start();
    vi.advanceTimersByTime(2 * DAY);
    vi.setSystemTime(GRANTED + 31 * DAY);
    expect(records).toHaveLength(1);
    for (const cb of resume) cb();
    expect(records).toEqual([]);
  });

  it('a short sleep keeps trust', () => {
    start();
    vi.setSystemTime(GRANTED + 8 * HOUR);
    for (const cb of resume) cb();
    expect(records).toHaveLength(1);
  });

  it('reviews once at start, so a gap while the app was closed counts', () => {
    vi.setSystemTime(GRANTED + 30 * DAY);
    start();
    expect(records).toEqual([]);
  });

  it('reviews when the signed-in account changes', () => {
    start();
    records = [{ ...records[0], accountId: 'user-b' }];
    for (const cb of accountChange) cb();
    expect(records).toEqual([]);
  });

  it('stops every check when stopped', () => {
    start();
    stop();
    expect(resume).toEqual([]);
    expect(accountChange).toEqual([]);
    vi.advanceTimersByTime(40 * DAY);
    expect(records).toHaveLength(1);
  });

  it('a review that fails is logged and the next one still runs', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let calls = 0;
    stop = startTrustReview({
      review: () => {
        calls += 1;
        if (calls === 1) throw new Error('settings unreadable');
        if (calls === 2) throw 'settings unreadable';
      },
      onResume: () => () => {},
      onAccountChange: () => () => {},
    });
    vi.advanceTimersByTime(2 * TRUST_REVIEW_EVERY_MS);
    expect(calls).toBe(3);
    expect(errors.mock.calls).toEqual([
      ['[trust] trust review failed', { name: 'Error' }],
      ['[trust] trust review failed', { name: 'Error' }],
    ]);
    errors.mockRestore();
  });
});
