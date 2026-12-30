// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createRevokedLinks } from '../revoked-links.ts';
import { keyedBuckets, tokenBucket } from '../token-bucket.ts';

describe('the handshake budget of a link', () => {
  it('allows a burst, then one per refill interval, and never saves up past the burst', () => {
    let t = 1_000;
    const bucket = tokenBucket(2, 100, () => t);
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
    t += 99;
    expect(bucket.take()).toBe(false);
    t += 1;
    expect([bucket.take(), bucket.take()]).toEqual([true, false]);
    t += 250;
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
    t += 10_000;
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, false]);
    t += 50;
    expect(bucket.take()).toBe(false);
    t += 50;
    expect(bucket.take()).toBe(true);
  });

  it('carries part of a refill interval over to the next token', () => {
    let t = 0;
    const bucket = tokenBucket(3, 100, () => t);
    expect([bucket.take(), bucket.take(), bucket.take()]).toEqual([true, true, true]);
    t = 150;
    expect(bucket.take()).toBe(true);
    t = 200;
    expect(bucket.take()).toBe(true);
    t = 260;
    expect(bucket.take()).toBe(false);
    t = 300;
    expect(bucket.take()).toBe(true);
  });

  it('starts counting a refill from the moment a full bucket is first used', () => {
    let t = 0;
    const bucket = tokenBucket(1, 100, () => t);
    t = 1_000;
    expect(bucket.take()).toBe(true);
    t = 1_099;
    expect(bucket.take()).toBe(false);
    t = 1_100;
    expect(bucket.take()).toBe(true);
  });
});

describe('a budget per user', () => {
  it('bounds new keys without evicting an existing bucket, then reclaims idle slots', () => {
    let now = 0;
    const budget = keyedBuckets(2, 1000, () => now, 1);
    expect(budget.take('a')).toBe(true);
    expect(budget.take('b')).toBe(false);
    expect(budget.size).toBe(1);
    expect(budget.take('a')).toBe(true);
    now = 2000;
    budget.sweep();
    expect(budget.take('b')).toBe(true);
  });

  it("gives each key its own burst, refills it, and forgets a key once its bucket would be full again", () => {
    let t = 0;
    const b = keyedBuckets(2, 100, () => t);
    expect([b.take('u'), b.take('u'), b.take('u'), b.take('v')]).toEqual([true, true, false, true]);
    t = 100;
    expect([b.take('u'), b.take('u')]).toEqual([true, false]);
    t = 199;
    b.sweep();
    expect(b.size).toBe(2);
    t = 200;
    b.sweep();
    expect(b.size).toBe(1);
    t = 300;
    b.sweep();
    expect(b.size).toBe(0);
    expect([b.take('u'), b.take('u'), b.take('u')]).toEqual([true, true, false]);
  });
});

describe('the links cut because they were removed', () => {
  it("remembers a cut link per user, with the newest token that proved it, for a while from the latest cut, apart from other users' links", () => {
    let t = 0;
    const r = createRevokedLinks({ keepMs: 1_000, max: 10, now: () => t });
    r.add('u', 'l1', 50);
    t = 500;
    r.add('v', 'l2', 70);
    expect([r.cutAt('u', 'l1'), r.cutAt('v', 'l1'), r.cutAt('u', 'l2'), r.cutAt('v', 'l2')]).toEqual([50, undefined, undefined, 70]);
    t = 800;
    r.add('u', 'l1', 40);
    expect(r.cutAt('u', 'l1')).toBe(50);
    t = 1_499;
    r.sweep();
    expect(r.size).toBe(2);
    t = 1_500;
    r.sweep();
    expect([r.cutAt('u', 'l1'), r.cutAt('v', 'l2'), r.size]).toEqual([50, undefined, 1]);
  });

  it('keeps at most its cap, forgetting the oldest first', () => {
    const r = createRevokedLinks({ keepMs: 1_000, max: 2, now: () => 0 });
    r.add('u', 'l1', 1);
    r.add('u', 'l2', 2);
    r.add('u', 'l1', 3);
    r.add('u', 'l3', 4);
    expect([r.cutAt('u', 'l1'), r.cutAt('u', 'l2'), r.cutAt('u', 'l3'), r.size]).toEqual([3, undefined, 4, 2]);
  });
});
