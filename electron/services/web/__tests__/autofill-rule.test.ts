import { describe, expect, it } from 'vitest';
import {
  LOGIN_PATTERN_MAX_LENGTH, LOGIN_PATTERN_MAX_PAGE_LENGTH, loginPatternOf, mayAutoFillLogin, mayFillLogin, pageMatchesLoginPattern,
} from '../autofill-rule.js';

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
  const user = (page: string | null) => ({ agentDriven: false, page });

  it('a user tab on the saved site is filled', () => {
    expect(mayAutoFillLogin(user('https://app.example.com/login'), { site: SITE })).toBe(true);
  });

  it('a user tab on any other address is not filled', () => {
    expect(mayAutoFillLogin(user('https://attacker.example/login'), { site: SITE })).toBe(false);
    expect(mayAutoFillLogin(user(null), { site: SITE })).toBe(false);
    expect(mayAutoFillLogin(user('https://app.example.com/'), { site: null })).toBe(false);
  });

  it('a login address pattern never reaches a page off the saved site', () => {
    const rule = { site: SITE, loginUrlPattern: 'login' };
    expect(mayAutoFillLogin(user('https://attacker.example/login'), rule)).toBe(false);
    expect(mayAutoFillLogin(user('https://sso.example.org/login'), { site: SITE, loginUrlPattern: '^https://sso\\.example\\.org/' })).toBe(false);
  });

  it('on the saved site, a login address pattern narrows filling to the pages it matches', () => {
    const rule = { site: SITE, loginUrlPattern: '/login|signin' };
    expect(mayAutoFillLogin(user('https://app.example.com/login'), rule)).toBe(true);
    expect(mayAutoFillLogin(user('https://app.example.com/dashboard'), rule)).toBe(false);
  });

  it('a pattern that is not a valid expression, or too long, is not used', () => {
    expect(mayAutoFillLogin(user('https://app.example.com/home'), { site: SITE, loginUrlPattern: '(' })).toBe(true);
    const long = 'x'.repeat(LOGIN_PATTERN_MAX_LENGTH + 1);
    expect(mayAutoFillLogin(user('https://app.example.com/home'), { site: SITE, loginUrlPattern: long })).toBe(true);
    expect(mayAutoFillLogin(user('https://attacker.example/home'), { site: SITE, loginUrlPattern: '(' })).toBe(false);
  });

  it('an agent tab still needs the saved site, whatever the pattern', () => {
    const rule = { site: SITE, loginUrlPattern: 'login' };
    expect(mayAutoFillLogin({ agentDriven: true, page: 'https://sso.example.org/login' }, rule)).toBe(false);
    expect(mayAutoFillLogin({ agentDriven: true, page: 'https://app.example.com/login' }, rule)).toBe(true);
  });
});

describe('the login address pattern', () => {
  it('is compiled only when it is a valid expression within the length cap', () => {
    expect(loginPatternOf('/login')).toBeInstanceOf(RegExp);
    expect(loginPatternOf('x'.repeat(LOGIN_PATTERN_MAX_LENGTH))).toBeInstanceOf(RegExp);
    expect(loginPatternOf('x'.repeat(LOGIN_PATTERN_MAX_LENGTH + 1))).toBeNull();
    expect(loginPatternOf('(')).toBeNull();
    expect(loginPatternOf('')).toBeNull();
    expect(loginPatternOf(null)).toBeNull();
  });

  it('matches nothing on a page address past the cap, so a crafted address cannot stall the check', () => {
    const pattern = /^(a+)+$/;
    expect(pageMatchesLoginPattern('a'.repeat(LOGIN_PATTERN_MAX_PAGE_LENGTH + 1), pattern)).toBe(false);
    expect(pageMatchesLoginPattern(null, pattern)).toBe(false);
    expect(pageMatchesLoginPattern('https://app.example.com/login', /login/)).toBe(true);
  });
});
