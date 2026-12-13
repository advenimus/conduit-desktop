// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  belongsTo,
  combinedVerdict,
  pageMatchesSite,
  typingVerdict,
  type AssetFacts,
  type Destination,
  type SecretOwnership,
} from '../secret-typing-rule.js';

const ASSET = 'asset-1';
const CRED = 'cred-1';
const WORK = { kind: 'personal', vaultId: 'lin-work' } as const;
const CLINIC = { kind: 'team', vaultId: 'tv-clinic' } as const;

const ssh: AssetFacts = { id: ASSET, vault: WORK, entryType: 'ssh', credentialId: CRED, site: null, pinned: true };
const web: AssetFacts = { id: ASSET, vault: WORK, entryType: 'web', credentialId: CRED, site: 'https://portal.example.com/login', pinned: true };

const inSession = (asset: AssetFacts | null, page: string | null = null, isWeb = false): Destination => ({ kind: 'session', asset, page, web: isWeb });

const embedded: SecretOwnership = { id: 'secret-1', vault: WORK, ownerId: ASSET, pinned: true };
const linkedCred: SecretOwnership = { id: CRED, vault: WORK, ownerId: null, pinned: false };
const ownLogin: SecretOwnership = { id: ASSET, vault: WORK, ownerId: null, pinned: false };
const elsewhere: SecretOwnership = { id: 'secret-2', vault: WORK, ownerId: 'asset-2', pinned: true };
const otherCred: SecretOwnership = { id: 'cred-2', vault: WORK, ownerId: null, pinned: false };

describe('belongsTo', () => {
  it('holds for the asset itself, a secret in its notes, and the credential it signs in with', () => {
    expect([ownLogin, embedded, linkedCred].map((s) => belongsTo(s, ssh))).toEqual([true, true, true]);
  });

  it('does not hold for another asset\'s secret or a credential the asset does not use', () => {
    expect([elsewhere, otherCred].map((s) => belongsTo(s, ssh))).toEqual([false, false]);
  });

  it('does not treat a missing credential as a match for a secret owned by nobody', () => {
    const noLogin: AssetFacts = { ...ssh, credentialId: null };
    expect(belongsTo({ id: 'x', vault: WORK, ownerId: null, pinned: false }, noLogin)).toBe(false);
  });

  it('holds only for a secret read from the vault the asset is in: copies of a vault share ids', () => {
    for (const secret of [ownLogin, embedded, linkedCred]) {
      expect(belongsTo({ ...secret, vault: CLINIC }, ssh)).toBe(false);
      expect(belongsTo({ ...secret, vault: { kind: 'team', vaultId: WORK.vaultId } }, ssh)).toBe(false);
      expect(belongsTo({ ...secret, vault: null }, ssh)).toBe(false);
    }
  });
});

describe('typingVerdict: destination pins', () => {
  it("asks when the asset's destination does not match its pin on this device", () => {
    const unpinned: AssetFacts = { ...ssh, pinned: false };
    expect([ownLogin, embedded, linkedCred].map((s) => typingVerdict(s, inSession(unpinned)))).toEqual(['ask', 'ask', 'ask']);
  });

  it("asks when an embedded secret's owner does not match its pin, though the asset's does", () => {
    expect(typingVerdict({ ...embedded, pinned: false }, inSession(ssh))).toBe('ask');
  });

  it("does not need a pin on a credential that is not embedded: the asset's pin holds the link", () => {
    expect([ownLogin, linkedCred].map((s) => typingVerdict({ ...s, pinned: false }, inSession(ssh)))).toEqual(['type', 'type']);
  });
});

describe('typingVerdict: sessions of an asset', () => {
  it('types a secret into a session of the asset it belongs to', () => {
    expect([ownLogin, embedded, linkedCred].map((s) => typingVerdict(s, inSession(ssh)))).toEqual(['type', 'type', 'type']);
  });

  it('asks before typing into a session of another asset', () => {
    expect([elsewhere, otherCred].map((s) => typingVerdict(s, inSession(ssh)))).toEqual(['ask', 'ask']);
  });

  it('asks before typing a secret from another vault into an asset\'s session, even under the same ids', () => {
    expect([ownLogin, embedded, linkedCred].map((s) => typingVerdict({ ...s, vault: CLINIC }, inSession(ssh)))).toEqual(['ask', 'ask', 'ask']);
    expect(typingVerdict({ ...linkedCred, vault: CLINIC }, inSession(web, 'https://portal.example.com/', true))).toBe('ask');
  });

  it('asks before typing into a session with no asset (a local shell, a server typed in, another vault)', () => {
    expect(typingVerdict(embedded, inSession(null))).toBe('ask');
  });

  it('asks before signing in to a server the caller named', () => {
    expect([embedded, linkedCred, ownLogin].map((s) => typingVerdict(s, { kind: 'new_connection' }))).toEqual(['ask', 'ask', 'ask']);
  });

  it('refuses a session Conduit has no record of', () => {
    expect(typingVerdict(embedded, { kind: 'unknown' })).toBe('refuse');
  });

  it('asks when a web asset\'s secret goes into a session that is not a web page', () => {
    expect(typingVerdict(embedded, inSession(web, null, false))).toBe('ask');
  });
});

describe('typingVerdict: web pages', () => {
  it('types into a page on the site saved on the asset', () => {
    expect(typingVerdict(embedded, inSession(web, 'https://portal.example.com/account?x=1', true))).toBe('type');
  });

  it('asks on a page of another site, even in a session of the right asset', () => {
    expect(typingVerdict(embedded, inSession(web, 'https://evil.example.net/login', true))).toBe('ask');
  });

  it('asks when the page address is unknown or the asset saved no site', () => {
    expect(typingVerdict(embedded, inSession(web, null, true))).toBe('ask');
    expect(typingVerdict(embedded, inSession({ ...web, site: null }, 'https://portal.example.com/', true))).toBe('ask');
  });

  it('asks when a web page belongs to an asset that is not a web asset', () => {
    expect(typingVerdict(embedded, inSession({ ...ssh, site: 'https://portal.example.com/' }, 'https://portal.example.com/', true))).toBe('ask');
  });

  it('asks on the saved site for a secret of another asset', () => {
    expect(typingVerdict(elsewhere, inSession(web, 'https://portal.example.com/', true))).toBe('ask');
  });
});

describe('pageMatchesSite', () => {
  const site = 'https://portal.example.com/login';

  it.each([
    ['same host, other path', 'https://portal.example.com/home', true],
    ['host in other letter case', 'https://PORTAL.example.com/', true],
    ['explicit default port', 'https://portal.example.com:443/', true],
    ['http copy of an https site', 'http://portal.example.com/login', false],
    ['parent domain', 'https://example.com/login', false],
    ['sub domain', 'https://a.portal.example.com/', false],
    ['look-alike suffix', 'https://portal.example.com.evil.net/', false],
    ['other port', 'https://portal.example.com:8443/', false],
    ['user info before another host', 'https://portal.example.com@evil.net/', false],
    ['not a web address', 'about:blank', false],
    ['file page', 'file:///portal.example.com/login', false],
    ['not an address at all', 'portal.example.com', false],
  ])('%s', (_label, page, expected) => {
    expect(pageMatchesSite(page, site)).toBe(expected);
  });

  it('lets an http site match its https copy, but not another port', () => {
    expect(pageMatchesSite('https://intranet.local/', 'http://intranet.local/')).toBe(true);
    expect(pageMatchesSite('http://intranet.local/', 'http://intranet.local/')).toBe(true);
    expect(pageMatchesSite('http://intranet.local:8080/', 'http://intranet.local/')).toBe(false);
  });

  it('matches nothing when the saved site is not a web address', () => {
    expect(pageMatchesSite('https://portal.example.com/', 'portal.example.com')).toBe(false);
    expect(pageMatchesSite('ftp://portal.example.com/', 'ftp://portal.example.com/')).toBe(false);
  });

  it('matches no page that is not http or https, even on the host of an http site', () => {
    expect(pageMatchesSite('ftp://intranet.local/', 'http://intranet.local/')).toBe(false);
    expect(pageMatchesSite('ws://intranet.local/', 'http://intranet.local/')).toBe(false);
  });

  it('matches nothing when the page or the site is missing', () => {
    expect(pageMatchesSite(null, site)).toBe(false);
    expect(pageMatchesSite('https://portal.example.com/', null)).toBe(false);
  });
});

describe('combinedVerdict', () => {
  it('refuses if any ref is refused, asks if any must ask, else types', () => {
    expect(combinedVerdict(['type', 'ask', 'refuse'])).toBe('refuse');
    expect(combinedVerdict(['type', 'ask'])).toBe('ask');
    expect(combinedVerdict(['ask', 'type'])).toBe('ask');
    expect(combinedVerdict(['type', 'type'])).toBe('type');
    expect(combinedVerdict([])).toBe('type');
  });
});
