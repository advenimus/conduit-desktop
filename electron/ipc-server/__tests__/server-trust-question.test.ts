// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { askUserToTrust, trustQuestionSummary, type AgentTrustDeps } from '../server-trust-question.js';
import { SUMMARY_MAX, summaryCut } from '../request-detail.js';
import type { ServerIdentity } from '../../services/host-trust/host-trust.js';

const rdp: ServerIdentity = {
  protocol: 'rdp',
  hop: 'target',
  host: 'pc01',
  port: 3389,
  fingerprint: 'AA:BB',
  description: 'CN=pc01.corp.lan',
  certificate: { issuer: 'CN=Corp CA', self_signed: false, valid_from: '2020-01-01T00:00:00.000Z', valid_to: '2021-01-01T00:00:00.000Z', problems: ['other_name', 'expired'] },
};
const ssh: ServerIdentity = { protocol: 'ssh', hop: 'target', host: 'web', port: 22, fingerprint: 'SHA256:x', description: 'ssh-ed25519' };

describe("an agent's question about a server", () => {
  it('puts the fingerprint and the advice before anything the server says about itself', () => {
    expect(trustQuestionSummary(rdp).split('\n')).toEqual([
      'Trust the certificate of pc01:3389 on this device and connect? Conduit has no trusted certificate for this server on this device yet.',
      'Fingerprint (SHA-256): AA:BB',
      "Say yes only if this fingerprint is the one the server's admin gives you.",
      'Warning: It was issued to a name other than pc01. That is common when you connect by IP address or a short name.',
      'Warning: It has expired.',
      'The server calls itself, unchecked: CN=pc01.corp.lan',
      'Issued by: CN=Corp CA',
      'Valid: 2020-01-01 to 2021-01-01',
    ]);
  });

  it('says a certificate signed itself, and shows an SSH key with its type', () => {
    const own = { ...rdp, certificate: { ...rdp.certificate!, self_signed: true, problems: [] } };
    expect(trustQuestionSummary(own)).toContain('Issued by: Itself (self-signed)');
    expect(trustQuestionSummary(own)).not.toContain('Warning');
    expect(trustQuestionSummary(ssh).split('\n')).toHaveLength(3);
    expect(trustQuestionSummary(ssh)).toContain('Fingerprint: SHA256:x (ssh-ed25519)');
  });

  it('flags a question longer than a short view shows', async () => {
    const ask = vi.fn(async () => ({ choice: 'deny', note: null }));
    const deps = {
      queue: { ask },
      questionVault: () => ({ id: 'v', name: 'Vault' }),
      agentName: 'Agent',
      tool: 'connection_open',
      target: 'pc01',
    } as unknown as AgentTrustDeps;
    const question = askUserToTrust(deps);
    await question(rdp, new AbortController().signal);
    await question(ssh, new AbortController().signal);
    expect(ask.mock.calls.map(([input]: unknown[]) => (input as { detail: { summary_cut: boolean } }).detail.summary_cut)).toEqual([true, false]);
  });
});

const RDP: ServerIdentity = { protocol: 'rdp', hop: 'target', host: '10.0.0.7', port: 3389, fingerprint: 'AB:CD:EF', description: 'CN=desk-7' };

describe('the question about a new server', () => {
  it('shows an SSH key with its kind', () => {
    const text = trustQuestionSummary({ protocol: 'ssh', hop: 'target', host: '10.0.0.5', port: 22, fingerprint: 'SHA256:new', description: 'ssh-ed25519' });
    expect(text.split('\n')).toEqual([
      'Trust the host key of 10.0.0.5:22 on this device and connect? Conduit has no trusted host key for this server on this device yet.',
      'Fingerprint: SHA256:new (ssh-ed25519)',
      "Say yes only if this fingerprint is the one the server's admin gives you.",
    ]);
  });

  it('shows the real fingerprint before anything the server says about itself', () => {
    const lines = trustQuestionSummary({ ...RDP, description: 'CN=desk-7, SHA-256: 11:22:33' }).split('\n');
    expect(lines[1]).toBe('Fingerprint (SHA-256): AB:CD:EF');
    expect(lines.at(-1)).toBe('The server calls itself, unchecked: CN=desk-7, SHA-256: 11:22:33');
  });

  it('cuts a long name of its own, so it cannot push the fingerprint away', () => {
    const lines = trustQuestionSummary({ ...RDP, description: 'x'.repeat(5_000) }).split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe(`The server calls itself, unchecked: ${'x'.repeat(120)}...`);
    expect(summaryCut(lines.join('\n'))).toBe(lines.join('\n').length > SUMMARY_MAX);
  });

  it('shows a name of its own that just fits as it is', () => {
    expect(trustQuestionSummary({ ...RDP, description: 'x'.repeat(120) }).split('\n')[3]).toBe(`The server calls itself, unchecked: ${'x'.repeat(120)}`);
  });

  it('always asks, also in Full auto, and connects only on a yes', async () => {
    const ask = vi.fn(async () => ({ choice: 'deny' as const }));
    const question = askUserToTrust({ queue: { ask: ask as never }, questionVault: () => ({ id: 'v1', name: 'Work' }) as never, agentName: 'agent', tool: 'connection_open', target: 'desk-7' });
    expect(await question(RDP, new AbortController().signal)).toMatchObject({ allowed: false });
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ kind: 'always_ask', chat_scope: false, detail: expect.objectContaining({ tool_class: 'always-ask', target: 'desk-7' }) }), expect.anything());
  });

  it('says nothing of a certificate that names no server', () => {
    expect(trustQuestionSummary({ ...RDP, description: '' })).not.toContain('calls itself');
  });
});
