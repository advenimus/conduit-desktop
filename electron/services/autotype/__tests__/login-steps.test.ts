import { describe, it, expect } from 'vitest';
import { loginSteps } from '../login-steps.js';

const login = { username: 'ana', password: 'pw-1' };

describe("the keys typed for an entry's login", () => {
  it('types the username', () => {
    expect(loginSteps(login, 'username')).toEqual([{ text: 'ana' }]);
  });

  it('types the password', () => {
    expect(loginSteps(login, 'password')).toEqual([{ text: 'pw-1', secret: true }]);
  });

  it('types the username, Tab, then the password', () => {
    expect(loginSteps(login, 'username_tab_password')).toEqual([{ text: 'ana' }, { tab: true }, { text: 'pw-1', secret: true }]);
  });

  it('refuses to type a part the login does not have', () => {
    expect(() => loginSteps({ password: 'pw-1' }, 'username')).toThrow('No username available');
    expect(() => loginSteps({ username: 'ana' }, 'password')).toThrow('No password available');
    expect(() => loginSteps({ password: 'pw-1' }, 'username_tab_password')).toThrow('No username available');
    expect(() => loginSteps({ username: 'ana' }, 'username_tab_password')).toThrow('No password available');
    expect(() => loginSteps({ username: '', password: 'pw-1' }, 'username')).toThrow('No username available');
    expect(() => loginSteps({ username: 'ana', password: '' }, 'password')).toThrow('No password available');
  });

  it('refuses an unknown choice of what to type', () => {
    expect(() => loginSteps(login, 'everything' as never)).toThrow('Choose what to type.');
  });
});
