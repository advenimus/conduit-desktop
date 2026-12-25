import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HostTrust, type ServerIdentity } from '../host-trust.js';
import { KnownHostsStore, hostPort, parseKnownHosts } from '../known-hosts.js';
import { TrustPromptManager, type TrustPromptInfo } from '../trust-prompts.js';
import { rdpCertificateIdentity, sshFingerprint, sshKeyType } from '../server-identity.js';

// `ssh-keygen -lf` of this key prints SHA256:CxiSOQZPidrPbPSfQ0yuEtkoeSZcKjvloMaDy/CbxCc.
const ED25519_BLOB = Buffer.from('AAAAC3NzaC1lZDI1NTE5AAAAIAl4ftcRbJLFx5Y/N7xBwgdgyZmV2zZ8piJU46FHytFy', 'base64');

// `openssl x509 -fingerprint -sha256` of this certificate prints the fingerprint below.
const CERT_PEM = `-----BEGIN CERTIFICATE-----
MIIBYDCCAQagAwIBAgIUQrgMbVeD/hwus/bn7drKxPSin1owCgYIKoZIzj0EAwIw
FjEUMBIGA1UEAwwLcmRwLmV4YW1wbGUwHhcNMjYxMjEzMDQzMTI3WhcNMzYxMjEw
MDQzMTI3WjAWMRQwEgYDVQQDDAtyZHAuZXhhbXBsZTBZMBMGByqGSM49AgEGCCqG
SM49AwEHA0IABN9PQdjSczbnGgrV1G69BX0pj37c55TizY01XEVJ5GUnQJJcAbLV
iqhR8n8baOTB4kmcyWWnaiwZUQKFZb1BRNOjMjAwMB0GA1UdDgQWBBSP26+bDZ/e
BXZM43y8zBMhDsFftjAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0gAMEUC
IACjnWbDVy7FP/ifgFTPXK7W2tfgNXtYynBE47Ls5oGNAiEAvIyP049XTwa6JCnh
9SXjLG2i1dR1DwwzGxUhcLvlcuQ=
-----END CERTIFICATE-----`;
const CERT_FINGERPRINT = '49:6A:01:C9:42:DB:A8:6E:FE:E6:4A:55:C9:84:EC:05:E8:01:24:8B:6F:C1:ED:60:C9:18:82:3E:79:B3:7C:99';

const IN_DATE = new Date('2030-01-01T00:00:00.000Z');

// Signed by "Test CA" for desk.example, 10.0.0.5 and fe80::1, with a subject of five 60-character units before the name.
const SIGNED_PEM = `-----BEGIN CERTIFICATE-----
MIIDFjCCArygAwIBAgIUGpdz0aEAUZZ8MHIiOgxGaiq2nnswCgYIKoZIzj0EAwIw
EjEQMA4GA1UEAwwHVGVzdCBDQTAeFw0yNjEyMjEyMDU5MTBaFw0zNjEyMTgyMDU5
MTBaMIIBejFFMEMGA1UECww8eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4
eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4MUUwQwYDVQQLDDx4eHh4eHh4
eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4
eHh4eHgxRTBDBgNVBAsMPHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4
eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eDFFMEMGA1UECww8eHh4eHh4eHh4
eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4
eHh4MUUwQwYDVQQLDDx4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4
eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHgxFTATBgNVBAMMDGRlc2suZXhhbXBs
ZTBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABGZ5x479UkfOcKSMJprncIaiR0uC
lisGNYDZNYzDlwcz/TrwGSmsplIOXbfpaCzQZilSs/nfnak+nIYg2MRKWCCjgYUw
gYIwHQYDVR0OBBYEFC1mCXBw4cZxLx3wEQS26nnVXztKMB8GA1UdIwQYMBaAFDKI
tHYXta8pxKFyyjeJymrvmDGkMA8GA1UdEwEB/wQFMAMBAf8wLwYDVR0RBCgwJoIM
ZGVzay5leGFtcGxlhwQKAAAFhxD+gAAAAAAAAAAAAAAAAAABMAoGCCqGSM49BAMC
A0gAMEUCIHQW6RDeEZ/DSWdRhd5V2y6qZUZ0QbazYii3dH/JDP19AiEAuRYzpptO
yhRIzN2eZOFWKpw+myQrtMFD8jLHkb+PkZ4=
-----END CERTIFICATE-----`;

// A public test certificate whose subject is longer than a short view shows, with the server's own name last.
const LAST_NAMED_PEM = `-----BEGIN CERTIFICATE-----
MIIEMDCCAxigAwIBAgIUZ61qEX2MJmbWu9KLCZxC7tKBgMQwDQYJKoZIhvcNAQEL
BQAwgbYxCzAJBgNVBAYTAkNBMRswGQYDVQQIDBJTb21ld2hlcmUgUHJvdmluY2Ux
IDAeBgNVBAcMF0EgVG93biBXaXRoIEEgTG9uZyBOYW1lMSkwJwYDVQQKDCBBbiBP
cmdhbml6YXRpb24gV2l0aCBBIExvbmcgTmFtZTEmMCQGA1UECwwdQSBEZXBhcnRt
ZW50IFdpdGggQSBMb25nIE5hbWUxFTATBgNVBAMMDGRlc2suZXhhbXBsZTAgFw0y
NjEyMjUxNzM0MTlaGA8yMTI2MTIwMTE3MzQxOVowgbYxCzAJBgNVBAYTAkNBMRsw
GQYDVQQIDBJTb21ld2hlcmUgUHJvdmluY2UxIDAeBgNVBAcMF0EgVG93biBXaXRo
IEEgTG9uZyBOYW1lMSkwJwYDVQQKDCBBbiBPcmdhbml6YXRpb24gV2l0aCBBIExv
bmcgTmFtZTEmMCQGA1UECwwdQSBEZXBhcnRtZW50IFdpdGggQSBMb25nIE5hbWUx
FTATBgNVBAMMDGRlc2suZXhhbXBsZTCCASIwDQYJKoZIhvcNAQEBBQADggEPADCC
AQoCggEBALEIIhzcv1/SafgUpmWkn2obYssT4yL0dg4OaVmIcMBch7HvjCPdXInN
5MkugSzKLfZlaQvZYMwj3fMtFY6hWELxodJmsiK6vitTRnp7Rcyf4QIfbP5/q3v0
vpKCPvzdPHWo+Vvtqh2W5cEN7AefrRJderBSs0b1dDmkVzlSA/yjtLuwPXHwuZ4y
IX9tciCqzc2BzuhSuXginjE8+7t7kF8MBTxdJy9CrrTpEI2E6rYy9+RVnAZIaWhY
RpZBvAishKcxFpSQRWmOTWPpQhqJVKxLnyHDDMQJi6xnAOnMwu1dL/0cL6nza/DH
zFr5bQwKbmIdE/Wmkaz2D6qeB+KYu1kCAwEAAaMyMDAwHQYDVR0OBBYEFDNXCD9D
emREmU0gOuiP0XXCItmGMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQAD
ggEBADzWexTfbAl6JBOEWap+Sdd95B1M5ho5oBXwhdeBBrZWM/iopvXaq3DDTEEq
cn8JPk3u/U/xNysWSMj+bLHRWIZNy2NRNG/uMYmDxmHZMGRnp+FNke+uiThOJFfh
Ewb2X72+/8vtNImMRwLnFhfRo8rUrmc5WaEQ/UVq4RS7uS6YN/XMpxziCmHCH2Fn
bhZD4s/LVLlR8/tRMZYU7PwplVhuTgmi+B7cWkK8gQal1DQDZemm/Qtun9eHUPtL
St0A5tenLElK5wqWzxtOILdg9L1tHaEk1VeDH2BMwGGseroywLL1wN79RgHlM9OX
KUPpD+eItRpi0SuFDz51rAZOqpo=
-----END CERTIFICATE-----`;

function factsOf(host: string, pem = CERT_PEM, now = IN_DATE) {
  const facts = rdpCertificateIdentity({ host, port: 3389, hop: 'target', pem }, now)?.certificate;
  if (!facts) throw new Error('not a certificate');
  return facts;
}

describe('server identity', () => {
  it('fingerprints an SSH host key the way OpenSSH prints it', () => {
    expect(sshFingerprint(ED25519_BLOB)).toBe('SHA256:CxiSOQZPidrPbPSfQ0yuEtkoeSZcKjvloMaDy/CbxCc');
    expect(sshKeyType(ED25519_BLOB)).toBe('ssh-ed25519');
    expect(sshKeyType(Buffer.from([0, 0, 0, 200, 1]))).toBe('unknown');
  });

  it('fingerprints an RDP certificate by its SHA-256 and names its subject', () => {
    expect(rdpCertificateIdentity({ host: 'rdp.example', port: 3389, hop: 'target', pem: CERT_PEM }, IN_DATE)).toEqual({
      protocol: 'rdp',
      hop: 'target',
      host: 'rdp.example',
      port: 3389,
      fingerprint: CERT_FINGERPRINT,
      description: 'CN=rdp.example',
      certificate: { issuer: 'CN=rdp.example', self_signed: true, valid_from: '2026-12-13T04:31:27.000Z', valid_to: '2036-12-10T04:31:27.000Z', problems: [] },
    });
    expect(rdpCertificateIdentity({ host: 'h', port: 1, hop: 'target', pem: 'not a certificate' })).toBeNull();
  });

  it('names what is wrong with a certificate', () => {
    expect(factsOf('rdp.example', CERT_PEM, new Date('2037-01-01T00:00:00.000Z')).problems).toEqual(['expired']);
    expect(factsOf('rdp.example', CERT_PEM, new Date('2020-01-01T00:00:00.000Z')).problems).toEqual(['not_yet_valid']);
    expect(factsOf('other.example').problems).toEqual(['other_name']);
    expect(factsOf('other.example', CERT_PEM, new Date('2037-01-01T00:00:00.000Z')).problems).toEqual(['other_name', 'expired']);
  });

  it.each(['desk.example', 'DESK.example', 'desk.example.', '10.0.0.5', 'fe80::1', '[fe80::1]', 'fe80::1%en0', '[fe80::1%en0]'])('knows a certificate issued to %s', (host) => {
    expect(factsOf(host, SIGNED_PEM).problems).toEqual([]);
  });

  it.each(['10.0.0.6', 'fe80::2', 'desk', 'example', 'sub.desk.example', 'bad name\0', ''])('flags a certificate not issued to %j', (host) => {
    expect(factsOf(host, SIGNED_PEM).problems).toEqual(['other_name']);
  });

  it('names the issuer of a certificate that did not sign itself', () => {
    expect(factsOf('desk.example', SIGNED_PEM)).toMatchObject({ issuer: 'CN=Test CA', self_signed: false });
  });

  it('puts the server name first when a short view would cut it off', () => {
    const identity = rdpCertificateIdentity({ host: 'desk.example', port: 3389, hop: 'target', pem: LAST_NAMED_PEM }, IN_DATE);
    expect(identity?.description).toMatch(/^CN=desk\.example, C=CA, .*OU=A Department With A Long Name$/);
  });

  it('cuts a long subject the server picked, and keeps its name', () => {
    const identity = rdpCertificateIdentity({ host: 'desk.example', port: 3389, hop: 'target', pem: SIGNED_PEM }, IN_DATE);
    expect(identity?.description).toHaveLength(203);
    expect(identity?.description).toMatch(/^CN=desk\.example, OU=x+, .*\.\.\.$/);
  });
});

describe('KnownHostsStore', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'known-hosts-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps each protocol, host and port apart, in a file only this user can read', () => {
    const file = join(dir, 'sub', 'known-hosts.json');
    const store = new KnownHostsStore(() => file);
    const known = { fingerprint: 'SHA256:a', description: 'ssh-ed25519', trustedAt: '2026-01-01T00:00:00.000Z' };
    store.remember('ssh', 'Server.Example', 22, known);
    expect(store.get('ssh', 'server.example', 22)).toEqual(known);
    expect(store.get('ssh', 'server.example', 2222)).toBeNull();
    expect(store.get('rdp', 'server.example', 22)).toBeNull();
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(Object.keys(JSON.parse(readFileSync(file, 'utf8')).hosts)).toEqual(['ssh server.example:22']);
  });

  it('brackets IPv6 addresses', () => {
    expect(hostPort('[FE80::1]', 3389)).toBe('[fe80::1]:3389');
    expect(hostPort('fe80::1', 22)).toBe('[fe80::1]:22');
  });

  it('drops entries it cannot read and treats a broken file as empty', () => {
    expect(parseKnownHosts(JSON.stringify({ hosts: { 'ssh a:22': { fingerprint: 'x', description: '', trustedAt: '' }, 'ftp a:21': { fingerprint: 'x', description: '', trustedAt: '' }, 'ssh b:22': { fingerprint: 1 } } }))).toEqual({
      'ssh a:22': { fingerprint: 'x', description: '', trustedAt: '' },
    });
    const file = join(dir, 'known-hosts.json');
    writeFileSync(file, '{not json');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(new KnownHostsStore(() => file).get('ssh', 'a', 22)).toBeNull();
    warn.mockRestore();
  });
});

describe('TrustPromptManager', () => {
  const info: Omit<TrustPromptInfo, 'request_id'> = {
    protocol: 'ssh', kind: 'new', hop: 'target', host: 'h', port: 22, connection_name: null, fingerprint: 'SHA256:a', description: 'ssh-ed25519', certificate: null, previous: null,
  };

  it('waits for the answer from the window', async () => {
    const prompts = new TrustPromptManager();
    const shown: TrustPromptInfo[] = [];
    prompts.setNotifier({ requested: (i) => (shown.push(i), true), resolved: () => {} });
    const outcome = prompts.request(info);
    expect(prompts.listPending()).toHaveLength(1);
    expect(prompts.answer(shown[0].request_id, 'always')).toBe(true);
    await expect(outcome).resolves.toBe('always');
    expect(prompts.answer(shown[0].request_id, 'once')).toBe(false);
  });

  it('counts no window, no answer in time and a closed connection as not trusted', async () => {
    const none = new TrustPromptManager();
    await expect(none.request(info)).resolves.toBe('no-window');

    vi.useFakeTimers();
    const timed = new TrustPromptManager(1_000);
    timed.setNotifier({ requested: () => true, resolved: () => {} });
    const late = timed.request(info);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(late).resolves.toBe('timeout');
    vi.useRealTimers();

    const closed = new AbortController();
    const aborted = new TrustPromptManager();
    aborted.setNotifier({ requested: () => true, resolved: () => {} });
    const open = aborted.request(info, closed.signal);
    closed.abort();
    await expect(open).resolves.toBe('aborted');
    expect(aborted.listPending()).toEqual([]);
  });
});

describe('HostTrust', () => {
  const identity: ServerIdentity = { protocol: 'rdp', hop: 'target', host: 'rdp.example', port: 3389, fingerprint: 'AA:BB', description: 'CN=rdp.example' };
  const stopped = new AbortController().signal;
  const now = () => new Date('2026-12-12T00:00:00.000Z');

  function memoryStore() {
    const hosts = new Map<string, { fingerprint: string; description: string; trustedAt: string }>();
    return {
      hosts,
      get: (p: string, h: string, port: number) => hosts.get(`${p} ${h}:${port}`) ?? null,
      remember: (p: string, h: string, port: number, k: { fingerprint: string; description: string; trustedAt: string }) => void hosts.set(`${p} ${h}:${port}`, k),
    };
  }

  it('connects to a trusted server without asking', async () => {
    const store = memoryStore();
    store.remember('rdp', 'rdp.example', 3389, { fingerprint: 'AA:BB', description: '', trustedAt: '' });
    const request = vi.fn();
    await expect(new HostTrust(store, { request }).forUser(null)(identity, stopped)).resolves.toEqual({ trusted: true });
    expect(request).not.toHaveBeenCalled();
  });

  it('asks the user about a new server; Always trust remembers it, Trust once does not', async () => {
    const store = memoryStore();
    const request = vi.fn(async () => 'once' as const);
    const trust = new HostTrust(store, { request }, now);
    await expect(trust.forUser('Desk')(identity, stopped)).resolves.toEqual({ trusted: true });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ kind: 'new', connection_name: 'Desk', fingerprint: 'AA:BB', previous: null }), stopped);
    expect(store.hosts.size).toBe(0);

    request.mockResolvedValueOnce('always' as never);
    await trust.forUser('Desk')(identity, stopped);
    expect(store.get('rdp', 'rdp.example', 3389)).toEqual({ fingerprint: 'AA:BB', description: 'CN=rdp.example', trustedAt: '2026-12-12T00:00:00.000Z' });
  });

  it('shows a changed certificate with the one it replaces and keeps the old one when refused', async () => {
    const store = memoryStore();
    store.remember('rdp', 'rdp.example', 3389, { fingerprint: 'OLD', description: 'CN=old', trustedAt: '2026-01-01T00:00:00.000Z' });
    const request = vi.fn(async () => 'cancel' as const);
    const verdict = await new HostTrust(store, { request }).forUser(null)(identity, stopped);
    expect(verdict).toEqual({ trusted: false, message: 'You did not trust the certificate of rdp.example:3389, so Conduit did not connect.' });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ kind: 'changed', previous: { fingerprint: 'OLD', description: 'CN=old', trusted_at: '2026-01-01T00:00:00.000Z' } }), stopped);
    expect(store.get('rdp', 'rdp.example', 3389)?.fingerprint).toBe('OLD');
  });

  it('refuses a changed certificate on an agent connection; the RDP changed-certificate answer is refuse', async () => {
    const store = memoryStore();
    store.remember('rdp', 'rdp.example', 3389, { fingerprint: 'OLD', description: 'CN=old', trustedAt: '' });
    const ask = vi.fn();
    const verdict = await new HostTrust(store, { request: vi.fn() }).forAgent(ask)(identity, stopped);
    expect(verdict.trusted).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });

  it('hands the certificate facts to the question', async () => {
    const certificate = { issuer: 'CN=Test CA', self_signed: false, valid_from: '', valid_to: '', problems: ['expired' as const] };
    const request = vi.fn(async () => 'cancel' as const);
    await new HostTrust(memoryStore(), { request }).forUser(null)({ ...identity, certificate }, stopped);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ certificate }), stopped);
  });

  describe('when another connection trusts a certificate while the question is open', () => {
    const other = { fingerprint: 'EE:FF', description: 'CN=other', trustedAt: '2026-12-12T00:00:00.000Z' };

    it('asks the user again, now as a changed certificate, instead of replacing it', async () => {
      const store = memoryStore();
      const request = vi
        .fn()
        .mockImplementationOnce(async () => {
          store.remember('rdp', 'rdp.example', 3389, other);
          return 'always';
        })
        .mockImplementationOnce(async () => 'cancel');
      const verdict = await new HostTrust(store, { request }, now).forUser(null)(identity, stopped);
      expect(verdict.trusted).toBe(false);
      expect(request.mock.calls.map(([asked]) => asked.kind)).toEqual(['new', 'changed']);
      expect(store.get('rdp', 'rdp.example', 3389)).toEqual(other);
    });

    it('connects without a second question when the same certificate was trusted', async () => {
      const store = memoryStore();
      const request = vi.fn(async () => {
        store.remember('rdp', 'rdp.example', 3389, { ...other, fingerprint: 'AA:BB' });
        return 'once' as const;
      });
      await expect(new HostTrust(store, { request }, now).forUser(null)(identity, stopped)).resolves.toEqual({ trusted: true });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it("refuses an agent's connection and keeps the certificate the user trusted", async () => {
      const store = memoryStore();
      const ask = vi.fn(async () => {
        store.remember('rdp', 'rdp.example', 3389, other);
        return { allowed: true as const };
      });
      const verdict = await new HostTrust(store, { request: vi.fn() }, now).forAgent(ask)(identity, stopped);
      expect(verdict).toMatchObject({ trusted: false, message: expect.stringMatching(/not the one trusted on this device/) });
      expect(store.get('rdp', 'rdp.example', 3389)).toEqual(other);
    });
  });

  it('says what went wrong when no one answered the user question', async () => {
    const trust = (outcome: 'timeout' | 'no-window' | 'aborted') => new HostTrust(memoryStore(), { request: async () => outcome }).forUser(null)(identity, stopped);
    await expect(trust('timeout')).resolves.toMatchObject({ trusted: false, message: expect.stringMatching(/within a minute/) });
    await expect(trust('no-window')).resolves.toMatchObject({ trusted: false, message: expect.stringMatching(/could not show the question/) });
    await expect(trust('aborted')).resolves.toMatchObject({ trusted: false, message: expect.stringMatching(/closed while the question/) });
  });
});
