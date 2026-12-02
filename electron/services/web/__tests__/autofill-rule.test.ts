import { describe, expect, it } from 'vitest';
import { mayFillLogin } from '../autofill-rule.js';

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
