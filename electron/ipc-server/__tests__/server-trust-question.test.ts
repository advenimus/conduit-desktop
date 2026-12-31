// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { askUserToTrust, trustQuestionSummary } from '../server-trust-question.js';
import { runWhileWanted } from '../../services/request-caller.js';
import { SUMMARY_MAX, summaryCut } from '../request-detail.js';
import type { ServerIdentity } from '../../services/host-trust/host-trust.js';

const RDP: ServerIdentity = { protocol: 'rdp', hop: 'target', host: '10.0.0.7', port: 3389, fingerprint: 'AB:CD:EF', description: 'CN=desk-7' };

describe('the question about a new server', () => {
  it('shows an SSH key with its kind', () => {
    const text = trustQuestionSummary({ protocol: 'ssh', hop: 'target', host: '10.0.0.5', port: 22, fingerprint: 'SHA256:new', description: 'ssh-ed25519' });
    expect(text.split('\n')).toEqual([
      'Trust the host key of 10.0.0.5:22 on this device and connect? Conduit has not trusted this server before.',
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

  it('connects no more on a yes that comes after the agent left', async () => {
    let left = false;
    const connected: boolean[] = [];
    const answer = await runWhileWanted(() => (left ? 'left' : null), async () => {
      const ask = async () => {
        left = true;
        return { choice: 'once' as const };
      };
      const question = askUserToTrust({ queue: { ask: ask as never }, questionVault: () => ({ id: 'v1', name: 'Work' }) as never, agentName: 'agent', tool: 'connection_open', target: 'desk-7' });
      connected.push((await question(RDP, new AbortController().signal)).allowed);
      return 'opened';
    });
    expect([answer, connected]).toEqual(['left', [false]]);
  });

  it('says nothing of a certificate that names no server', () => {
    expect(trustQuestionSummary({ ...RDP, description: '' })).not.toContain('calls itself');
  });
});
