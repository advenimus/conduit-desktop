// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { teamAuditEventOf } from '../team-audit.js';
import { buildActionRecord, type ActionFacts } from '../action-record.js';

const TEAM = { id: 'tv-1', name: 'Clinic', kind: 'team' as const };

function record(requestType: string, over: Partial<ActionFacts> = {}) {
  return buildActionRecord({
    id: 'r', at: 1, durationMs: 1, userId: 'u', caller: 'outside', agentName: 'Codex', requestType, toolClass: 'act',
    vault: TEAM, asset: { id: 'e1', name: 'Front desk', session_id: null }, summary: null,
    approvals: [{ kind: 'answer', choice: 'once' }], outcome: { type: 'Success', payload: null }, ...over,
  });
}

describe('an agent action in the team audit log', () => {
  it('is logged like the same change made by hand, saying which agent did it', () => {
    expect(teamAuditEventOf(record('CredentialDelete'))).toEqual({
      action: 'entry_delete',
      targetType: 'entry',
      targetId: 'e1',
      targetName: 'Front desk',
      teamVaultId: 'tv-1',
      details: { via: 'agent', agent: 'Codex', agent_self_declared: true, tool: 'credential_delete', approval: 'once' },
    });
  });

  it('maps creating, changing, deleting and revealing to the team log\'s actions', () => {
    const action = (type: string, over: Partial<ActionFacts> = {}) => teamAuditEventOf(record(type, over))?.action ?? null;
    expect(['CredentialCreate', 'DocumentCreate', 'SshKeyGenerate'].map((t) => action(t))).toEqual(['entry_create', 'entry_create', 'entry_create']);
    for (const t of ['EntryUpdateNotes', 'DocumentUpdate', 'SecretCreate', 'SecretCapture', 'SecretRotate', 'SecretCommit', 'SecretDiscard', 'KbWrite', 'KbLog', 'KbVerify', 'KbArchive', 'KbImportNotes']) {
      expect([t, action(t)]).toEqual([t, 'entry_update']);
    }
    expect(action('CredentialGet', { toolClass: 'always-ask' })).toBe('entry_view');
    expect(action('CredentialGet', { toolClass: 'look' })).toBeNull();
  });

  it('leaves out reads and session actions, as the team log does for people', () => {
    for (const t of ['EntryList', 'EntryGetInfo', 'TerminalExecute', 'RdpScreenshot', 'ConnectionOpenEntry']) expect(teamAuditEventOf(record(t))).toBeNull();
  });

  it('logs only what ran in a team vault', () => {
    expect(teamAuditEventOf(record('CredentialDelete', { outcome: { type: 'Error', payload: { code: 'APPROVAL_DENIED' } } }))).toBeNull();
    expect(teamAuditEventOf(record('CredentialDelete', { vault: { id: '/v/a.conduit', name: 'a', kind: 'personal' } }))).toBeNull();
    expect(teamAuditEventOf(record('CredentialDelete', { vault: null }))).toBeNull();
  });

  it('names no target when the action had none, and an agent Conduit started as not self-declared', () => {
    expect(teamAuditEventOf(record('KbImportNotes', { asset: null, caller: 'conduit', agentName: null }))).toMatchObject({
      targetId: undefined, targetName: undefined, details: { agent: null, agent_self_declared: false },
    });
  });
});
