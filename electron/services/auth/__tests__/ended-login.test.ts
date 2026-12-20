// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppwriteException } from 'node-appwrite';
import { CHECK_INTERVAL_MS, CHECK_TIMEOUT_MS, EndedLoginWatch, isEndedLoginAnswer, SESSION_ENDED_REASON, SUSPECT_GAP_MS } from '../ended-login.js';

const appwrite = (code: number, type: string) => new AppwriteException('message', code, type);

describe('isEndedLoginAnswer', () => {
  it.each([
    ['the session was revoked, expired, or the account deleted (a guest asking for its account)', appwrite(401, 'general_unauthorized_scope')],
    ['the account was blocked', appwrite(403, 'user_blocked')],
  ])('ends the login when %s', (_what, answer) => {
    expect(isEndedLoginAnswer(answer)).toBe(true);
  });

  it.each([
    ['the device is offline', new TypeError('fetch failed')],
    ['the check timed out', Object.assign(new Error('timed out'), { name: 'TimeoutError' })],
    ['the server failed', appwrite(500, 'general_unknown')],
    ['the server is unavailable', appwrite(503, 'general_server_error')],
    ['the server limits the rate', appwrite(429, 'general_rate_limit_exceeded')],
    ['the second sign-in step is pending', appwrite(401, 'user_more_factors_required')],
    ['a 401 of another kind', appwrite(401, 'user_unauthorized')],
    ['a guest-scope type with another status', appwrite(403, 'general_unauthorized_scope')],
    ['a blocked type with another status', appwrite(401, 'user_blocked')],
    ['a plain object shaped like the answer', { code: 401, type: 'general_unauthorized_scope' }],
    ['nothing went wrong', null],
  ])('keeps the login when %s', (_what, answer) => {
    expect(isEndedLoginAnswer(answer)).toBe(false);
  });
});

function setup(opts: { answer?: () => Promise<unknown>; login?: () => string | null } = {}) {
  const checkAccount = vi.fn(opts.answer ?? (() => Promise.resolve({ $id: 'u1' })));
  const endLogin = vi.fn(async () => undefined);
  const watch = new EndedLoginWatch({ checkAccount, currentLogin: opts.login ?? (() => 'secret-a'), endLogin });
  return { watch, checkAccount, endLogin };
}

const ended = () => Promise.reject(appwrite(401, 'general_unauthorized_scope'));

describe('EndedLoginWatch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('signs out when a refused call is confirmed by an ended-login answer', async () => {
    const { watch, endLogin } = setup({ answer: ended });
    await watch.suspect();
    expect(endLogin).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith('[auth] The server ended this session; signing out');
  });

  it('tells the user in plain words why they were signed out', () => {
    expect(SESSION_ENDED_REASON).toBe('You were signed out because your session ended. Sign in again to keep going.');
  });

  it('leaves no timer behind once the check answers', async () => {
    const { watch } = setup();
    await watch.suspect();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('logs a thrown non-error as Error', async () => {
    const { watch, endLogin } = setup({ answer: () => Promise.reject('text') });
    await watch.suspect();
    expect(endLogin).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith('[auth] The account check got no definitive answer', { name: 'Error' });
  });

  it('keeps the login when the account check succeeds', async () => {
    const { watch, endLogin, checkAccount } = setup();
    await watch.suspect();
    expect(checkAccount).toHaveBeenCalledTimes(1);
    expect(endLogin).not.toHaveBeenCalled();
  });

  it.each([
    ['offline', () => Promise.reject(new TypeError('fetch failed'))],
    ['a server error', () => Promise.reject(appwrite(500, 'general_unknown'))],
    ['a rate limit', () => Promise.reject(appwrite(429, 'general_rate_limit_exceeded'))],
    ['a pending second sign-in step', () => Promise.reject(appwrite(401, 'user_more_factors_required'))],
  ])('keeps the login on %s and logs only the error name', async (_what, answer) => {
    const { watch, endLogin } = setup({ answer });
    await watch.suspect();
    expect(endLogin).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith('[auth] The account check got no definitive answer', { name: expect.any(String) });
  });

  it('keeps the login when the check times out', async () => {
    const { watch, endLogin } = setup({ answer: () => new Promise(() => undefined) });
    const run = watch.suspect();
    await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS);
    await run;
    expect(endLogin).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith('[auth] The account check got no definitive answer', { name: 'TimeoutError' });
  });

  it('still acts on an answer that comes just inside the time limit', async () => {
    let settle: (v: unknown) => void = () => undefined;
    const { watch, endLogin } = setup({ answer: () => new Promise((_, reject) => (settle = reject)) });
    const run = watch.suspect();
    await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS - 1);
    settle(appwrite(401, 'general_unauthorized_scope'));
    await run;
    expect(endLogin).toHaveBeenCalledTimes(1);
  });

  it('checks nothing when signed out (local mode)', async () => {
    const { watch, checkAccount } = setup({ login: () => null });
    await watch.suspect();
    watch.start();
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(checkAccount).not.toHaveBeenCalled();
    watch.stop();
  });

  it('keeps a login that replaced the one being checked', async () => {
    let login = 'secret-a';
    const { watch, endLogin } = setup({
      login: () => login,
      answer: () => {
        login = 'secret-b';
        return ended();
      },
    });
    await watch.suspect();
    expect(endLogin).not.toHaveBeenCalled();
  });

  it('shares one check between refused calls that arrive together', async () => {
    const { watch, checkAccount, endLogin } = setup({ answer: ended });
    const first = watch.suspect();
    await watch.suspect();
    expect(endLogin).toHaveBeenCalledTimes(1);
    await Promise.all([first, watch.suspect()]);
    expect(checkAccount).toHaveBeenCalledTimes(1);
    expect(endLogin).toHaveBeenCalledTimes(1);
  });

  it('waits a little before checking again after refused calls', async () => {
    const { watch, checkAccount } = setup();
    await watch.suspect();
    await vi.advanceTimersByTimeAsync(SUSPECT_GAP_MS - 1);
    await watch.suspect();
    expect(checkAccount).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await watch.suspect();
    expect(checkAccount).toHaveBeenCalledTimes(2);
  });

  it('checks on a schedule while running, so an idle app notices too', async () => {
    const { watch, checkAccount, endLogin } = setup();
    watch.start();
    watch.start();
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS - 1);
    expect(checkAccount).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(checkAccount).toHaveBeenCalledTimes(1);
    checkAccount.mockImplementation(ended);
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(checkAccount).toHaveBeenCalledTimes(2);
    expect(endLogin).toHaveBeenCalledTimes(1);
    watch.stop();
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 2);
    expect(checkAccount).toHaveBeenCalledTimes(2);
  });

  it('logs a failed sign-out by name and never throws', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { watch, endLogin } = setup({ answer: ended });
    endLogin.mockRejectedValueOnce(new RangeError('detail'));
    await expect(watch.suspect()).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalledWith('[auth] Signing out after the session ended failed', { name: 'RangeError' });
  });
});
