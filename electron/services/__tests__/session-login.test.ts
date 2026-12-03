import { describe, it, expect } from 'vitest';
import { loginForWindow, loginStaysInMain, sessionLogin, type LoginVault } from '../session-login.js';

function vault(): LoginVault & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    resolveCredential: (entryId) => {
      asked.push(`entry:${entryId}`);
      if (entryId === 'web1') {
        return { source: 'inline', source_entry_id: 'web1', username: 'ana', password: 'entry-pw', domain: 'CORP', private_key: null };
      }
      if (entryId === 'linked') {
        return { source: 'explicit', source_entry_id: 'cred-2', username: 'svc', password: 'linked-pw', domain: null, private_key: 'KEY' };
      }
      return null;
    },
    getCredential: (id) => {
      asked.push(`credential:${id}`);
      return { username: 'admin', password: 'picked-pw', domain: null, private_key: null, ssh_auth_method: 'password' };
    },
  };
}

describe('the login of a session the user opens', () => {
  it("is the entry's own login, read from its vault", () => {
    const v = vault();
    expect(sessionLogin(v, { entryId: 'web1' }, {})).toStrictEqual({ username: 'ana', password: 'entry-pw', domain: 'CORP' });
    expect(v.asked).toEqual(['entry:web1']);
  });

  it("carries the linked stored login's own SSH sign-in preference", () => {
    const v = vault();
    expect(sessionLogin(v, { entryId: 'linked' }, {})).toStrictEqual({
      username: 'svc', password: 'linked-pw', privateKey: 'KEY', sshAuthMethod: 'password',
    });
    expect(v.asked).toEqual(['entry:linked', 'credential:cred-2']);
  });

  it('is the stored login the user picked, read from the vault', () => {
    const v = vault();
    expect(sessionLogin(v, { entryId: 'web1', credentialId: 'cred-1' }, {})).toStrictEqual({
      username: 'admin', password: 'picked-pw', sshAuthMethod: 'password',
    });
    expect(v.asked).toEqual(['credential:cred-1']);
  });

  it('never takes a login from the window when the session comes from the vault', () => {
    const v = vault();
    const typed = { username: 'x', password: 'window-pw', domain: 'D', privateKey: 'window-key' };
    expect(sessionLogin(v, { entryId: 'web1' }, typed)).toStrictEqual({ username: 'ana', password: 'entry-pw', domain: 'CORP' });
    expect(sessionLogin(v, { entryId: 'bare' }, typed)).toStrictEqual({});
  });

  it('is what the user typed for a quick connect, which uses no vault', () => {
    expect(sessionLogin(null, {}, { password: 'typed', username: '', domain: '', privateKey: '' })).toStrictEqual({ password: 'typed' });
    expect(sessionLogin(null, { entryId: '', credentialId: null }, { username: 'me' })).toStrictEqual({ username: 'me' });
    expect(sessionLogin(null, {}, {})).toStrictEqual({});
  });

  it('refuses a vault login with no vault to read it from', () => {
    expect(() => sessionLogin(null, { entryId: 'web1' }, {})).toThrow('Name the vault this entry is in.');
    expect(() => sessionLogin(null, { credentialId: 'cred-1' }, {})).toThrow('Name the vault this entry is in.');
  });
});

describe('what the window sees of an entry\'s login', () => {
  const resolved = { source: 'inline', source_entry_id: 'e1', source_folder_id: null, username: 'ana', password: 'pw-1', domain: 'CORP', private_key: 'KEY-1' };

  it.each(['ssh', 'rdp'])('for a %s entry: who signs in, never the password or key', (type) => {
    expect(loginForWindow(type, resolved)).toStrictEqual({
      source: 'inline', source_entry_id: 'e1', source_folder_id: null, username: 'ana', password: null, domain: 'CORP', private_key: null,
      has_password: true, has_private_key: true,
    });
  });

  it.each(['web', 'vnc', 'credential', 'command'])('for a %s entry: the whole login, as before', (type) => {
    expect(loginForWindow(type, resolved)).toStrictEqual({ ...resolved, has_password: true, has_private_key: true });
  });

  it('says when there is no password or key', () => {
    expect(loginForWindow('ssh', { ...resolved, password: '', private_key: null })).toMatchObject({ has_password: false, has_private_key: false });
    expect(loginForWindow('ssh', null)).toBeNull();
  });

  it('keeps the login in the main process for SSH and RDP only', () => {
    expect(['ssh', 'rdp', 'vnc', 'web', 'credential'].filter(loginStaysInMain)).toEqual(['ssh', 'rdp']);
  });
});
