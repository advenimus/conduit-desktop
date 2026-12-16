// @vitest-environment node
import { afterAll, describe, expect, it, vi } from 'vitest';
import { mayAutoFillLogin, mayFillLogin, type AutoFillRule, type FillTarget } from '../autofill-rule.js';
import {
  LOGIN_PATTERN_INVALID_MESSAGE, LOGIN_PATTERN_MAX_LENGTH, LOGIN_PATTERN_MAX_PAGE_LENGTH, LOGIN_PATTERN_TOO_LONG_MESSAGE, loginPatternInConfig, loginPatternProblem, usableLoginPattern,
} from '../login-pattern.js';
import { createLoginPatternMatcher, type PatternWorker } from '../login-pattern-match.js';

const SITE = 'https://app.example.com';

describe('where a web asset login may be filled', () => {
  it('a user tab is filled on any page, including sign-in on another address', () => {
    expect(mayFillLogin({ agentDriven: false, page: 'https://sso.example.org/login' }, SITE)).toBe(true);
    expect(mayFillLogin({ agentDriven: false, page: null }, null)).toBe(true);
  });

  it('an agent tab is filled on the saved site', () => {
    expect(mayFillLogin({ agentDriven: true, page: 'https://app.example.com/login' }, SITE)).toBe(true);
  });

  it('an agent tab is not filled on another site', () => {
    expect(mayFillLogin({ agentDriven: true, page: 'https://elsewhere.example.net/' }, SITE)).toBe(false);
  });

  it('an agent tab is not filled when the asset has no saved site or the page is unknown', () => {
    expect(mayFillLogin({ agentDriven: true, page: 'https://app.example.com/' }, null)).toBe(false);
    expect(mayFillLogin({ agentDriven: true, page: null }, SITE)).toBe(false);
  });
});

describe('where a login may be filled on page load, with no click', () => {
  const matcher = createLoginPatternMatcher();
  afterAll(() => matcher.stop());
  const user = (page: string | null) => () => ({ agentDriven: false, page });
  const may = (target: () => FillTarget, rule: AutoFillRule) => mayAutoFillLogin(target, rule, matcher);

  it('a user tab on the saved site is filled', async () => {
    expect(await may(user('https://app.example.com/login'), { site: SITE })).toBe(true);
  });

  it('a user tab on any other address is not filled', async () => {
    expect(await may(user('https://attacker.example/login'), { site: SITE })).toBe(false);
    expect(await may(user(null), { site: SITE })).toBe(false);
    expect(await may(user('https://app.example.com/'), { site: null })).toBe(false);
  });

  it('a login address pattern never reaches a page off the saved site', async () => {
    const rule = { site: SITE, loginUrlPattern: 'login' };
    expect(await may(user('https://attacker.example/login'), rule)).toBe(false);
    expect(await may(user('https://sso.example.org/login'), { site: SITE, loginUrlPattern: '^https://sso\\.example\\.org/' })).toBe(false);
  });

  it('on the saved site, a login address pattern narrows filling to the pages it matches', async () => {
    const rule = { site: SITE, loginUrlPattern: '/login|signin' };
    expect(await may(user('https://app.example.com/login'), rule)).toBe(true);
    expect(await may(user('https://app.example.com/dashboard'), rule)).toBe(false);
  });

  it('a pattern that is not a valid expression, or too long, is not used', async () => {
    expect(await may(user('https://app.example.com/home'), { site: SITE, loginUrlPattern: '(' })).toBe(true);
    const long = 'x'.repeat(LOGIN_PATTERN_MAX_LENGTH + 1);
    expect(await may(user('https://app.example.com/home'), { site: SITE, loginUrlPattern: long })).toBe(true);
    expect(await may(user('https://attacker.example/home'), { site: SITE, loginUrlPattern: '(' })).toBe(false);
  });

  it('an agent tab still needs the saved site, whatever the pattern', async () => {
    const rule = { site: SITE, loginUrlPattern: 'login' };
    expect(await may(() => ({ agentDriven: true, page: 'https://sso.example.org/login' }), rule)).toBe(false);
    expect(await may(() => ({ agentDriven: true, page: 'https://app.example.com/login' }), rule)).toBe(true);
  });

  it('is not filled when the page changed while the pattern ran', async () => {
    let page = 'https://app.example.com/login';
    const target = () => ({ agentDriven: false, page });
    const checking = may(target, { site: SITE, loginUrlPattern: 'login' });
    page = 'https://app.example.com/other';
    expect(await checking).toBe(false);
  });
});

describe('the login address pattern', () => {
  it('can be saved only as a valid expression within the length cap', () => {
    expect(loginPatternProblem('/login')).toBeNull();
    expect(loginPatternProblem('')).toBeNull();
    expect(loginPatternProblem(undefined)).toBeNull();
    expect(loginPatternProblem('x'.repeat(LOGIN_PATTERN_MAX_LENGTH))).toBeNull();
    expect(loginPatternProblem('x'.repeat(LOGIN_PATTERN_MAX_LENGTH + 1))).toBe(LOGIN_PATTERN_TOO_LONG_MESSAGE);
    expect(loginPatternProblem('(')).toBe(LOGIN_PATTERN_INVALID_MESSAGE);
    expect(loginPatternProblem(42)).toBe(LOGIN_PATTERN_INVALID_MESSAGE);
  });

  it('is used, when read from shared data, only when it could have been saved', () => {
    expect(usableLoginPattern('/login')).toBe('/login');
    expect(usableLoginPattern('x'.repeat(LOGIN_PATTERN_MAX_LENGTH + 1))).toBeNull();
    expect(usableLoginPattern('(')).toBeNull();
    expect(usableLoginPattern('')).toBeNull();
    expect(usableLoginPattern(null)).toBeNull();
    expect(usableLoginPattern({})).toBeNull();
  });

  it('is read from an entry config field by field', () => {
    expect(loginPatternInConfig({ autofill: { loginUrlPattern: '/login' } })).toBe('/login');
    expect(loginPatternInConfig({ autofill: null })).toBeUndefined();
    expect(loginPatternInConfig(null)).toBeUndefined();
  });
});

describe('running a login address pattern', () => {
  it('a pattern that backtracks for hours matches nothing within the time limit, and the main process keeps running', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const matcher = createLoginPatternMatcher(200);
    let ticks = 0;
    const ticker = setInterval(() => ticks++, 10);
    const started = Date.now();
    const page = `https://x.example/${'a'.repeat(40)}`;
    expect(await matcher.matches('(a+)+b', page)).toBe(false);
    clearInterval(ticker);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(ticks).toBeGreaterThan(5);
    expect(warn).toHaveBeenCalledWith('[autofill] a login URL pattern took too long and is not used until Conduit restarts', { limitMs: 200 });

    // Not run again this app run; other patterns still match on a new worker.
    const again = Date.now();
    expect(await matcher.matches('(a+)+b', page)).toBe(false);
    expect(Date.now() - again).toBeLessThan(50);
    expect(await matcher.matches('aaa$', page)).toBe(true);
    matcher.stop();
    warn.mockRestore();
  });

  it('matches nothing on a page address past the cap, or with no page', async () => {
    const matcher = createLoginPatternMatcher();
    expect(await matcher.matches('a', 'a'.repeat(LOGIN_PATTERN_MAX_PAGE_LENGTH + 1))).toBe(false);
    expect(await matcher.matches('a', null)).toBe(false);
    expect(await matcher.matches('login', 'https://app.example.com/login')).toBe(true);
    matcher.stop();
  });

  it('counts the time limit from when the worker runs, not from its start-up', async () => {
    vi.useFakeTimers();
    const listeners: Record<string, (arg?: unknown) => void> = {};
    const posted: unknown[] = [];
    const fake: PatternWorker = {
      postMessage: (m) => void posted.push(m),
      on: (event: string, fn: (arg?: unknown) => void) => {
        listeners[event] = fn;
        return fake;
      },
      terminate: async () => 0,
      unref: () => undefined,
    } as PatternWorker;
    const matcher = createLoginPatternMatcher(100, () => fake);
    const result = matcher.matches('login', 'https://app.example.com/login');
    await vi.advanceTimersByTimeAsync(500);
    expect(posted).toEqual([]);
    listeners.online!();
    await vi.advanceTimersByTimeAsync(0);
    expect(posted).toEqual([{ id: 1, pattern: 'login', page: 'https://app.example.com/login' }]);
    listeners.message!({ id: 1, matches: true });
    expect(await result).toBe(true);
    vi.useRealTimers();
  });
});
