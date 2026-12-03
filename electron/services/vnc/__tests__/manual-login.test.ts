import { describe, it, expect } from 'vitest';
import { manualVncLogin, type VncLoginVault } from '../manual-login.js';

function vault(): VncLoginVault & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    resolveCredential: (entryId) => {
      asked.push(`entry:${entryId}`);
      return entryId === 'mac' ? { username: 'ana', password: 'entry-pw' } : { username: null, password: null };
    },
    getCredential: (id) => {
      asked.push(`credential:${id}`);
      return { username: 'admin', password: 'picked-pw' };
    },
  };
}

describe('the login of a VNC session the user opens', () => {
  it('is the entry\'s own login, read from its vault', () => {
    const v = vault();
    expect(manualVncLogin(v, { entryId: 'mac' }, {})).toStrictEqual({ username: 'ana', password: 'entry-pw' });
    expect(v.asked).toEqual(['entry:mac']);
  });

  it('is the stored login the user picked, read from the vault', () => {
    const v = vault();
    expect(manualVncLogin(v, { entryId: 'mac', credentialId: 'cred-1' }, {})).toStrictEqual({ username: 'admin', password: 'picked-pw' });
    expect(v.asked).toEqual(['credential:cred-1']);
  });

  it('never takes a login from the window when the session comes from the vault', () => {
    const v = vault();
    expect(manualVncLogin(v, { entryId: 'mac' }, { username: 'x', password: 'window-pw' })).toStrictEqual({ username: 'ana', password: 'entry-pw' });
    expect(manualVncLogin(v, { entryId: 'bare' }, { username: 'x', password: 'window-pw' })).toStrictEqual({});
  });

  it('is what the user typed for a quick connect, which uses no vault', () => {
    expect(manualVncLogin(null, {}, { password: 'typed', username: '' })).toStrictEqual({ password: 'typed' });
    expect(manualVncLogin(null, {}, {})).toStrictEqual({});
  });

  it('refuses a vault login with no vault to read it from', () => {
    expect(() => manualVncLogin(null, { entryId: 'mac' }, {})).toThrow('Name the vault this entry is in.');
    expect(() => manualVncLogin(null, { credentialId: 'cred-1' }, {})).toThrow('Name the vault this entry is in.');
  });
});
