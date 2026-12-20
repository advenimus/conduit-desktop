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

describe('server identity', () => {
  it('fingerprints an SSH host key the way OpenSSH prints it', () => {
    expect(sshFingerprint(ED25519_BLOB)).toBe('SHA256:CxiSOQZPidrPbPSfQ0yuEtkoeSZcKjvloMaDy/CbxCc');
    expect(sshKeyType(ED25519_BLOB)).toBe('ssh-ed25519');
    expect(sshKeyType(Buffer.from([0, 0, 0, 200, 1]))).toBe('unknown');
  });

  it('fingerprints an RDP certificate by its SHA-256 and names its subject', () => {
    expect(rdpCertificateIdentity({ host: 'rdp.example', port: 3389, hop: 'target', pem: CERT_PEM })).toEqual({
      protocol: 'rdp',
      hop: 'target',
      host: 'rdp.example',
      port: 3389,
      fingerprint: CERT_FINGERPRINT,
      description: 'CN=rdp.example',
    });
    expect(rdpCertificateIdentity({ host: 'h', port: 1, hop: 'target', pem: 'not a certificate' })).toBeNull();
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
    protocol: 'ssh', kind: 'new', hop: 'target', host: 'h', port: 22, connection_name: null, fingerprint: 'SHA256:a', description: 'ssh-ed25519', previous: null,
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

  it('says what went wrong when no one answered the user question', async () => {
    const trust = (outcome: 'timeout' | 'no-window' | 'aborted') => new HostTrust(memoryStore(), { request: async () => outcome }).forUser(null)(identity, stopped);
    await expect(trust('timeout')).resolves.toMatchObject({ trusted: false, message: expect.stringMatching(/within a minute/) });
    await expect(trust('no-window')).resolves.toMatchObject({ trusted: false, message: expect.stringMatching(/could not show the question/) });
    await expect(trust('aborted')).resolves.toMatchObject({ trusted: false, message: expect.stringMatching(/closed while the question/) });
  });
});
