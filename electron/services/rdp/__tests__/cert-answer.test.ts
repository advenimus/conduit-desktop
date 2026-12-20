import { describe, it, expect, vi } from 'vitest';
import { answerHelperCertificate } from '../engines/cert-answer.js';
import { HostTrust } from '../../host-trust/host-trust.js';
import type { KnownHost, KnownHostsLookup, ServerProtocol } from '../../host-trust/known-hosts.js';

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

function frame(fields: Record<string, unknown>): Buffer {
  return Buffer.from(JSON.stringify({ id: 7, host: 'rdp.example', port: 3389, hop: 'target', mismatch: false, changed: false, pem: CERT_PEM, ...fields }));
}

class MemoryStore implements KnownHostsLookup {
  hosts = new Map<string, KnownHost>();
  get(protocol: ServerProtocol, host: string, port: number): KnownHost | null {
    return this.hosts.get(`${protocol} ${host}:${port}`) ?? null;
  }
  remember(protocol: ServerProtocol, host: string, port: number, known: KnownHost): void {
    this.hosts.set(`${protocol} ${host}:${port}`, known);
  }
}

const stopped = new AbortController().signal;

describe('answerHelperCertificate', () => {
  it('accepts a certificate this device trusts for the host and port', async () => {
    const store = new MemoryStore();
    store.remember('rdp', 'rdp.example', 3389, { fingerprint: CERT_FINGERPRINT, description: 'CN=rdp.example', trustedAt: '' });
    const trust = new HostTrust(store, { request: vi.fn() });
    await expect(answerHelperCertificate(frame({}), trust.forAgent(vi.fn()), stopped)).resolves.toEqual({ id: 7, accept: true, refusal: null });
  });

  it('refuses a changed certificate on an agent connection without asking', async () => {
    const store = new MemoryStore();
    store.remember('rdp', 'rdp.example', 3389, { fingerprint: 'AA:BB', description: 'CN=old', trustedAt: '' });
    const ask = vi.fn();
    const answer = await answerHelperCertificate(frame({ changed: true }), new HostTrust(store, { request: vi.fn() }).forAgent(ask), stopped);
    expect(answer).toMatchObject({ id: 7, accept: false, refusal: expect.stringMatching(/not the one trusted on this device/) });
    expect(ask).not.toHaveBeenCalled();
  });

  it('refuses a changed certificate the user did not accept', async () => {
    const store = new MemoryStore();
    store.remember('rdp', 'rdp.example', 3389, { fingerprint: 'AA:BB', description: 'CN=old', trustedAt: '' });
    const request = vi.fn(async () => 'cancel' as const);
    const answer = await answerHelperCertificate(frame({ changed: true }), new HostTrust(store, { request }).forUser('Desk'), stopped);
    expect(answer.accept).toBe(false);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ protocol: 'rdp', kind: 'changed', fingerprint: CERT_FINGERPRINT }), stopped);
  });

  it('asks about a gateway certificate under the gateway address', async () => {
    const check = vi.fn(async () => ({ trusted: true as const }));
    await answerHelperCertificate(frame({ host: 'gw.example', port: 443, hop: 'gateway' }), check, stopped);
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ protocol: 'rdp', hop: 'gateway', host: 'gw.example', port: 443 }), stopped);
  });

  it('refuses when there is no check, no certificate or no id', async () => {
    await expect(answerHelperCertificate(frame({}), undefined, stopped)).resolves.toMatchObject({ id: 7, accept: false });
    await expect(answerHelperCertificate(frame({ pem: '' }), async () => ({ trusted: true }), stopped)).resolves.toMatchObject({ id: 7, accept: false });
    await expect(answerHelperCertificate(frame({ id: 'x' }), async () => ({ trusted: true }), stopped)).resolves.toMatchObject({ id: null, accept: false });
  });

  it('refuses when the check fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const answer = await answerHelperCertificate(frame({}), async () => { throw new Error('boom'); }, stopped);
    expect(answer).toMatchObject({ accept: false, refusal: expect.stringMatching(/could not check the certificate of rdp\.example:3389/) });
    error.mockRestore();
  });
});
