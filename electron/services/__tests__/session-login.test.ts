import { describe, it, expect } from 'vitest';
import { loginForWindow, openingAddress, openingLogin, sessionLogin, type LoginVault } from '../session-login.js';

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
    getEntryMeta: (id) => KINDS[id] ?? { entry_type: 'credential', credential_type: null, config: {} },
  };
}

const KINDS: Record<string, { entry_type: string; credential_type: string | null; config: Record<string, unknown> }> = {
  host1: { entry_type: 'ssh', credential_type: null, config: {} },
  gateway: { entry_type: 'credential', credential_type: 'rd_gateway', config: {} },
  chip: { entry_type: 'credential', credential_type: null, config: { embedded: { owner_id: 'web1' } } },
  article: { entry_type: 'credential', credential_type: null, config: { kb: { kind: 'note' } } },
  sshkey: { entry_type: 'credential', credential_type: 'ssh_key', config: {} },
};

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

  it('refuses a picked id that is not a stored login, reading nothing from it', () => {
    for (const id of ['host1', 'gateway', 'chip', 'article']) {
      const v = vault();
      expect(() => sessionLogin(v, { entryId: 'web1', credentialId: id }, {})).toThrow('That is not a stored login. Pick one from the list.');
      expect(v.asked).toEqual([]);
    }
  });

  it('takes a picked SSH key login', () => {
    expect(sessionLogin(vault(), { credentialId: 'sshkey' }, {})).toMatchObject({ username: 'admin' });
  });

  it('refuses a vault login with no vault to read it from', () => {
    expect(() => sessionLogin(null, { entryId: 'web1' }, {})).toThrow('Name the vault this entry is in.');
    expect(() => sessionLogin(null, { credentialId: 'cred-1' }, {})).toThrow('Name the vault this entry is in.');
  });
});

describe('what the window sees of an entry\'s login', () => {
  const resolved = { source: 'inline', source_entry_id: 'e1', source_folder_id: null, username: 'ana', password: 'pw-1', domain: 'CORP', private_key: 'KEY-1' };

  it('is who signs in and whether there is a password or key, never the values, for every entry type', () => {
    expect(loginForWindow(resolved)).toStrictEqual({
      source: 'inline', source_entry_id: 'e1', source_folder_id: null, username: 'ana', domain: 'CORP',
      has_password: true, has_private_key: true,
    });
  });

  it('says when there is no password or key', () => {
    expect(loginForWindow({ ...resolved, password: '', private_key: null })).toMatchObject({ has_password: false, has_private_key: false });
    expect(loginForWindow(null)).toBeNull();
  });
});

describe('where and as whom a checked session opens', () => {
  const entries = [
    { id: 'web1', entry_type: 'ssh', created_at: '2026-01-01', host: 'web1.lan', port: 2222 },
    { id: 'bare', entry_type: 'ssh', created_at: '2026-01-02', host: null, port: null },
  ];
  const checked = (entryId: string | null) => ({
    origin: { vault: { kind: 'personal' as const, vaultId: 'lin-A' }, entryId, openedBy: { kind: 'manual' as const } },
    vault: { ...vault(), getEntryMeta: (id: string) => entries.find((e) => e.id === id) ?? vault().getEntryMeta(id), listEntries: () => entries },
  });
  const quick = { origin: { vault: null, entryId: null, openedBy: { kind: 'manual' as const } }, vault: null };
  const limit = (max: number) => ({ authService: { getAuthState: () => ({ authMode: 'cloud', profile: { tier: { features: { max_connections: max } } } }) } });

  it("connects to the entry's saved address, not one the window sends", () => {
    expect(openingAddress(checked('web1'), { host: 'elsewhere', port: 1 }, 22)).toEqual({ host: 'web1.lan', port: 2222 });
  });

  it('connects to the typed address for a quick connect, on the default port when none is typed', () => {
    expect(openingAddress(quick, { host: 'typed.lan' }, 3389)).toEqual({ host: 'typed.lan', port: 3389 });
    expect(openingAddress(checked(null), { host: 'typed.lan', port: 2200 }, 22)).toEqual({ host: 'typed.lan', port: 2200 });
  });

  it('refuses when there is no host', () => {
    expect(() => openingAddress(checked('bare'), { host: 'elsewhere' }, 22)).toThrow('There is no host to connect to.');
    expect(() => openingAddress(quick, {}, 22)).toThrow('There is no host to connect to.');
  });

  it('refuses an entry the plan has locked, and reads the login of one it has not', () => {
    expect(() => openingLogin(limit(1), checked('bare'), null, {})).toThrow('This entry is locked.');
    expect(openingLogin(limit(1), checked('web1'), null, {})).toStrictEqual({ username: 'ana', password: 'entry-pw', domain: 'CORP' });
  });

  it('reads a stored login picked for a quick connect, which no plan lock covers', () => {
    expect(openingLogin(limit(0), checked(null), 'cred-1', { password: 'typed' })).toMatchObject({ username: 'admin', password: 'picked-pw' });
    expect(openingLogin(limit(0), quick, null, { password: 'typed' })).toStrictEqual({ password: 'typed' });
  });
});
