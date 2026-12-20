// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createPairingGate, PLAN_ANSWER_MAX_AGE_MS } from '../pairing-gate.js';

function gate(answers: boolean[]) {
  let clock = 1_000_000;
  const ask = vi.fn(async () => answers.shift() ?? false);
  const onLapsed = vi.fn();
  const g = createPairingGate({ ask, now: () => clock, onLapsed });
  return { g, ask, onLapsed, tick: (ms: number) => (clock += ms) };
}

describe("the host's check of the account's plan for its paired phones", () => {
  it('asks the plan once, then reuses the answer for a minute', async () => {
    const t = gate([true, false]);
    expect(await t.g.allows()).toBe(true);
    t.tick(PLAN_ANSWER_MAX_AGE_MS - 1);
    expect(await t.g.allows()).toBe(true);
    expect(t.ask).toHaveBeenCalledTimes(1);
    t.tick(1);
    expect(await t.g.allows()).toBe(false);
    expect(t.ask).toHaveBeenCalledTimes(2);
  });

  it('shares one question among requests that come together', async () => {
    const t = gate([true]);
    expect(await Promise.all([t.g.allows(), t.g.allows(), t.g.allows()])).toEqual([true, true, true]);
    expect(t.ask).toHaveBeenCalledTimes(1);
  });

  it('says when a plan that allowed pairing lapsed, once, and not for a plan that never did', async () => {
    const t = gate([false, true, false, false]);
    await t.g.allows();
    expect(t.onLapsed).not.toHaveBeenCalled();
    t.tick(PLAN_ANSWER_MAX_AGE_MS);
    await t.g.allows();
    t.tick(PLAN_ANSWER_MAX_AGE_MS);
    await t.g.allows();
    expect(t.onLapsed).toHaveBeenCalledTimes(1);
    t.tick(PLAN_ANSWER_MAX_AGE_MS);
    await t.g.allows();
    expect(t.onLapsed).toHaveBeenCalledTimes(1);
  });

  it('knows a lapse only from an answer it holds', async () => {
    const t = gate([false, true]);
    expect(t.g.lapsed()).toBe(false);
    await t.g.allows();
    expect(t.g.lapsed()).toBe(true);
    t.g.forget();
    expect(t.g.lapsed()).toBe(false);
    expect(await t.g.allows()).toBe(true);
    expect(t.g.lapsed()).toBe(false);
  });

  it('asks again at once after it is told to forget, as when the account changed or the relay refused the plan', async () => {
    const t = gate([true, false]);
    await t.g.allows();
    t.g.forget();
    expect(await t.g.allows()).toBe(false);
    expect(t.ask).toHaveBeenCalledTimes(2);
  });

  it('drops an answer that was asked for before it was told to forget', async () => {
    let answer!: (allowed: boolean) => void;
    const ask = vi.fn(() => new Promise<boolean>((resolve) => (answer = resolve)));
    const g = createPairingGate({ ask, now: () => 0, onLapsed: () => {} });
    const early = g.allows();
    g.forget();
    answer(true);
    expect(await early).toBe(true);
    const later = g.allows();
    expect(ask).toHaveBeenCalledTimes(2);
    answer(false);
    expect(await later).toBe(false);
  });

  it('keeps sharing the question asked after a forget when an earlier one answers late', async () => {
    const answers: ((allowed: boolean) => void)[] = [];
    const ask = vi.fn(() => new Promise<boolean>((resolve) => answers.push(resolve)));
    const g = createPairingGate({ ask, now: () => 0, onLapsed: () => {} });
    const early = g.allows();
    g.forget();
    const fresh = g.allows();
    answers[0]!(true);
    await early;
    const joined = g.allows();
    expect(ask).toHaveBeenCalledTimes(2);
    answers[1]!(false);
    expect(await Promise.all([fresh, joined])).toEqual([false, false]);
  });

  it('serves nothing when the plan could not be checked, and asks again next time', async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(true);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const g = createPairingGate({ ask, now: () => 0, onLapsed: () => {} });
    expect(await g.allows()).toBe(false);
    expect(g.lapsed()).toBe(false);
    expect(await g.allows()).toBe(true);
    expect(warn).toHaveBeenCalledWith('[remote] the plan check failed; nothing is served until it answers', { name: 'Error' });
    warn.mockRestore();
  });
});
