import { describe, expect, it } from 'vitest';
import { mayAutoFillLogin, mayFillLogin } from '../autofill-rule.js';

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

  it("a page on the entry's login address pattern is filled", () => {
    const rule = { site: SITE, loginUrlPattern: '^https://sso\\.example\\.org/' };
    expect(mayAutoFillLogin(user('https://sso.example.org/login'), rule)).toBe(true);
    expect(mayAutoFillLogin(user('https://attacker.example/?https://sso.example.org/'), rule)).toBe(false);
  });

  it('a pattern that is not a valid expression matches nothing', () => {
    expect(mayAutoFillLogin(user('https://sso.example.org/login'), { site: SITE, loginUrlPattern: '(' })).toBe(false);
  });

  it('an agent tab still needs the saved site, whatever the pattern', () => {
    const rule = { site: SITE, loginUrlPattern: 'sso' };
    expect(mayAutoFillLogin({ agentDriven: true, page: 'https://sso.example.org/login' }, rule)).toBe(false);
    expect(mayAutoFillLogin({ agentDriven: true, page: 'https://app.example.com/login' }, rule)).toBe(true);
  });
});
