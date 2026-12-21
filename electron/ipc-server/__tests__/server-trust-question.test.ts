// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { ServerIdentity } from '../../services/host-trust/host-trust.js';
import { askUserToTrust, trustQuestionSummary, type AgentTrustDeps } from '../server-trust-question.js';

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
      'SHA-256: AA:BB',
      "Allow only if this fingerprint is the one the server's admin gives you.",
      'Warning: It was issued to a name other than pc01. That is common when you connect by IP address or a short name.',
      'Warning: It has expired.',
      'Issued to: CN=pc01.corp.lan',
      'Issued by: CN=Corp CA',
      'Valid: 2020-01-01 to 2021-01-01',
    ]);
  });

  it('says a certificate signed itself, and shows an SSH key with its type', () => {
    const own = { ...rdp, certificate: { ...rdp.certificate!, self_signed: true, problems: [] } };
    expect(trustQuestionSummary(own)).toContain('Issued by: Itself (self-signed)');
    expect(trustQuestionSummary(own)).not.toContain('Warning');
    expect(trustQuestionSummary(ssh).split('\n')).toHaveLength(3);
    expect(trustQuestionSummary(ssh)).toContain('Key: ssh-ed25519 SHA256:x');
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
