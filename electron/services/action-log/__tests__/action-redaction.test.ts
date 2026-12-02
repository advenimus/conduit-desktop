// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ACTION_SUMMARY_MAX, redactSummary } from '../action-redaction.js';

const VAULT_SECRET = 'Fake-Vault-Value-91';
const scrub = (text: string) => text.split(VAULT_SECRET).join('[credential: Admin]');

describe('what an action record keeps of the text an agent sent', () => {
  it('keeps a command, typed text, an address or a search after scrubbing', () => {
    expect(redactSummary('TerminalExecute', 'systemctl restart nginx', scrub)).toBe('systemctl restart nginx');
    expect(redactSummary('TerminalSendKeys', 'ls -la\r', scrub)).toBe('ls -la\r');
    expect(redactSummary('RdpType', 'hello world', scrub)).toBe('hello world');
    expect(redactSummary('WebSessionNavigate', 'https://example.test/', scrub)).toBe('https://example.test/');
    expect(redactSummary('ConnectionOpen', 'ssh 10.0.0.5:22', scrub)).toBe('ssh 10.0.0.5:22');
    expect(redactSummary('EntrySearch', 'web', scrub)).toBe('web');
    expect(redactSummary('TerminalWrite', 'ls -la\r', scrub)).toBe('ls -la\r');
    expect(redactSummary('WebSessionCreate', 'https://example.test/', scrub)).toBe('https://example.test/');
    expect(redactSummary('KbSearch', 'certs', scrub)).toBe('certs');
  });

  it('replaces a vault secret value the way output scrubbing does', () => {
    expect(redactSummary('TerminalExecute', `mysql -p${VAULT_SECRET} -e 'select 1'`, scrub))
      .toBe("mysql -p[credential: Admin] -e 'select 1'");
  });

  it('hides plaintext !!secret!! spans', () => {
    expect(redactSummary('VncType', 'login !!Fake-Inline-77!! now', scrub)).toBe('login [SECRET_1] now');
  });

  it('keeps secret refs as refs', () => {
    expect(redactSummary('WebSessionType', 'pw {{cred:abc:password}} go', scrub)).toBe('pw {{cred:abc:password}} go');
  });

  it('leaves typed text out when it is one lone word that could be a password or a code', () => {
    expect(redactSummary('RdpType', 'Fake-Typed-Pw-5', scrub)).toBeNull();
    expect(redactSummary('VncType', '123456', scrub)).toBeNull();
    expect(redactSummary('TerminalSendKeys', 'hunter22\r', scrub)).toBeNull();
    expect(redactSummary('WebSessionType', '  abcdef  ', scrub)).toBeNull();
    expect(redactSummary('TerminalWrite', 'abcdefgh', scrub)).toBeNull();
    // Short keys and a scrubbed value are not in doubt.
    expect(redactSummary('TerminalSendKeys', 'y\r', scrub)).toBe('y\r');
    expect(redactSummary('RdpType', 'abcde', scrub)).toBe('abcde');
    expect(redactSummary('RdpType', VAULT_SECRET, scrub)).toBe('[credential: Admin]');
  });

  it('keeps a lone word when it is not typed text, like a search', () => {
    expect(redactSummary('KbSearch', 'certificates', scrub)).toBe('certificates');
  });

  it('leaves the text out when nothing can scrub it (no vault open)', () => {
    expect(redactSummary('TerminalExecute', 'ls -la', null)).toBeNull();
  });

  it('leaves out the text of every other request, such as form values, scripts and names', () => {
    for (const type of ['WebSessionFillInput', 'WebSessionExecuteJs', 'CredentialCreate', 'SecretCreate', 'DocumentCreate', 'KbWrite', 'Unknown']) {
      expect(redactSummary(type, 'some text here', scrub)).toBeNull();
    }
  });

  it('has nothing to keep when the request had no text', () => {
    expect(redactSummary('TerminalExecute', null, scrub)).toBeNull();
  });

  it('cuts long text after scrubbing, so a secret at the cut is still replaced', () => {
    const long = `${'a '.repeat((ACTION_SUMMARY_MAX - 5) / 2)}${VAULT_SECRET}`;
    const kept = redactSummary('TerminalExecute', long, scrub)!;
    expect(kept).not.toContain(VAULT_SECRET.slice(0, 5));
    expect(kept.length).toBe(ACTION_SUMMARY_MAX + 1);
    expect(kept.endsWith('…')).toBe(true);
    expect(redactSummary('TerminalExecute', 'x y'.padEnd(ACTION_SUMMARY_MAX, 'z'), scrub)).toHaveLength(ACTION_SUMMARY_MAX);
  });
});
