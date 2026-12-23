import { describe, expect, it } from 'vitest';
import { entryIdsOf, vaultUseOf } from '../vault-requests.js';

const SECRET = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('which requests name a vault', () => {
  it('entry and credential lists and searches cover every open vault', () => {
    for (const type of ['EntryList', 'EntrySearch', 'CredentialList']) expect([type, vaultUseOf({ type })]).toEqual([type, 'every']);
  });

  it('entry, credential, secret and command requests act on one vault', () => {
    const one = [
      'EntryGetInfo', 'EntryUpdateNotes', 'CredentialGet', 'CredentialCreate', 'CredentialDelete', 'SshKeyGenerate',
      'SecretCreate', 'SecretRotate', 'SecretCommit', 'SecretDiscard', 'SecretCapture', 'CommandExecute',
    ];
    for (const type of one) expect([type, vaultUseOf({ type, payload: {} })]).toEqual([type, 'one']);
  });

  it('opening a server by hand needs a vault only to sign in with a stored credential or a ref', () => {
    const open = (payload: Record<string, unknown>) => vaultUseOf({ type: 'ConnectionOpen', payload });
    expect(open({ host: 'h', username: 'root', password: 'typed' })).toBe('optional');
    expect(open({ host: 'h', credential_id: null })).toBe('optional');
    expect(open({ host: 'h', credential_id: '' })).toBe('optional');
    expect(open({ host: 'h', credential_id: 'c1' })).toBe('one');
    expect(open({ host: 'h', username: `{{cred:${SECRET}.username}}` })).toBe('one');
    expect(open({ host: 'h', password: `{{secret:${SECRET}}}` })).toBe('one');
    expect(open({ host: 'h', password: 42 })).toBe('optional');
  });

  it('every other request keeps the vault in front for now', () => {
    for (const type of ['TerminalExecute', 'GetTierInfo']) {
      expect([type, vaultUseOf({ type, payload: {} })]).toEqual([type, null]);
    }
  });

  it('the open-session list covers every open vault', () => {
    expect(vaultUseOf({ type: 'ConnectionList', payload: {} })).toBe('every');
  });

  it('opening an asset\'s session names the vault the asset is in', () => {
    expect(vaultUseOf({ type: 'ConnectionOpenEntry', payload: { entry_id: 'e1' } })).toBe('one');
    expect(entryIdsOf({ type: 'ConnectionOpenEntry', payload: { entry_id: 'e1' } })).toEqual(['e1']);
  });
});

describe('document and knowledge base requests name a vault', () => {
  it('reading, creating or changing a document or an article acts on one vault', () => {
    const one = [
      'EntryGetDocument', 'DocumentCreate', 'DocumentUpdate', 'KbContext', 'KbRead', 'KbWrite', 'KbLog', 'KbVerify',
      'KbArchive', 'KbImportNotes', 'KbDismissMigration',
    ];
    for (const type of one) expect([type, vaultUseOf({ type, payload: {} })]).toEqual([type, 'one']);
  });

  it('a knowledge search covers every open vault, unless it is about one asset', () => {
    expect(vaultUseOf({ type: 'KbSearch', payload: { query: 'dns' } })).toBe('every');
    expect(vaultUseOf({ type: 'KbSearch', payload: { query: 'dns', entry_id: '' } })).toBe('every');
    expect(vaultUseOf({ type: 'KbSearch', payload: { query: 'dns', entry_id: 'e1' } })).toBe('one');
  });

  it('reads the document, article and asset ids each request acts on', () => {
    expect(entryIdsOf({ type: 'EntryGetDocument', payload: { id: 'd1' } })).toEqual(['d1']);
    expect(entryIdsOf({ type: 'DocumentUpdate', payload: { id: 'd1', content: 'x' } })).toEqual(['d1']);
    expect(entryIdsOf({ type: 'DocumentCreate', payload: { name: 'n', folder_id: 'f1' } })).toEqual([]);
    expect(entryIdsOf({ type: 'KbContext', payload: { entry_id: 'e1' } })).toEqual(['e1']);
    expect(entryIdsOf({ type: 'KbContext', payload: { folder_id: 'f1' } })).toEqual([]);
    expect(entryIdsOf({ type: 'KbSearch', payload: { query: 'q', entry_id: 'e1' } })).toEqual(['e1']);
    expect(entryIdsOf({ type: 'KbRead', payload: { article_id: 'a1' } })).toEqual(['a1']);
    expect(entryIdsOf({ type: 'KbWrite', payload: { article_id: 'a1', content: 'x' } })).toEqual(['a1']);
    expect(entryIdsOf({ type: 'KbWrite', payload: { scope: 'asset', entry_id: 'e1', kind: 'facts' } })).toEqual(['e1']);
    expect(entryIdsOf({ type: 'KbWrite', payload: { article_id: 'a1', entry_id: 'e1' } })).toEqual(['a1', 'e1']);
    expect(entryIdsOf({ type: 'KbWrite', payload: { scope: 'vault', kind: 'playbook' } })).toEqual([]);
    expect(entryIdsOf({ type: 'KbLog', payload: { entry_id: 'e1', text: 't' } })).toEqual(['e1']);
    expect(entryIdsOf({ type: 'KbVerify', payload: { article_id: 'a1' } })).toEqual(['a1']);
    expect(entryIdsOf({ type: 'KbArchive', payload: { article_id: 'a1' } })).toEqual(['a1']);
    expect(entryIdsOf({ type: 'KbImportNotes', payload: { entry_id: 'e1', articles: [] } })).toEqual(['e1']);
    expect(entryIdsOf({ type: 'KbDismissMigration', payload: { entry_id: 'e1' } })).toEqual(['e1']);
  });
});

describe('the entries a request acts on, to check they are in the vault it names', () => {
  it('reads each request\'s entry id field', () => {
    expect(entryIdsOf({ type: 'EntryGetInfo', payload: { id: 'e1' } })).toEqual(['e1']);
    expect(entryIdsOf({ type: 'EntryUpdateNotes', payload: { id: 'e1', notes: 'x' } })).toEqual(['e1']);
    expect(entryIdsOf({ type: 'CredentialGet', payload: { id: 'c1' } })).toEqual(['c1']);
    expect(entryIdsOf({ type: 'CredentialDelete', payload: { id: 'c1' } })).toEqual(['c1']);
    expect(entryIdsOf({ type: 'SecretCreate', payload: { owner_id: 'e1' } })).toEqual(['e1']);
    expect(entryIdsOf({ type: 'SecretCapture', payload: { owner_id: 'e1', connection_id: 's1' } })).toEqual(['e1']);
    expect(entryIdsOf({ type: 'CommandExecute', payload: { entry_id: 'e1' } })).toEqual(['e1']);
    expect(entryIdsOf({ type: 'ConnectionOpen', payload: { credential_id: 'c1' } })).toEqual(['c1']);
  });

  it('reads a secret named by id or by ref', () => {
    for (const type of ['SecretRotate', 'SecretCommit', 'SecretDiscard']) {
      expect(entryIdsOf({ type, payload: { secret: SECRET } })).toEqual([SECRET]);
      expect(entryIdsOf({ type, payload: { secret: `{{secret:${SECRET}|Admin}}` } })).toEqual([SECRET]);
      expect(entryIdsOf({ type, payload: { secret: `{{cred:${SECRET}.totp}}` } })).toEqual([SECRET]);
    }
  });

  it('leaves out a missing or malformed id, which the request then reports itself', () => {
    expect(entryIdsOf({ type: 'EntryGetInfo', payload: {} })).toEqual([]);
    expect(entryIdsOf({ type: 'EntryGetInfo', payload: { id: '' } })).toEqual([]);
    expect(entryIdsOf({ type: 'CredentialGet', payload: { id: 7 } })).toEqual([]);
    expect(entryIdsOf({ type: 'ConnectionOpen', payload: { credential_id: null } })).toEqual([]);
    expect(entryIdsOf({ type: 'SecretCommit', payload: { secret: 'not a ref' } })).toEqual([]);
    expect(entryIdsOf({ type: 'CredentialCreate', payload: { name: 'n' } })).toEqual([]);
    expect(entryIdsOf({ type: 'EntryList' })).toEqual([]);
  });
});
