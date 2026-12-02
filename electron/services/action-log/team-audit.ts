/**
 * An agent's change in a team vault goes to the team audit log as the same action a person's
 * change would, with the agent in its details. Reads and session actions are not team log events.
 */

import type { AuditEvent } from '../audit.js';
import type { ActionRecord } from './action-record.js';

type TeamAction = 'entry_create' | 'entry_update' | 'entry_delete' | 'entry_view';

const ACTIONS: Readonly<Record<string, TeamAction>> = {
  CredentialCreate: 'entry_create',
  DocumentCreate: 'entry_create',
  SshKeyGenerate: 'entry_create',
  EntryUpdateNotes: 'entry_update',
  DocumentUpdate: 'entry_update',
  SecretCreate: 'entry_update',
  SecretCapture: 'entry_update',
  SecretRotate: 'entry_update',
  SecretCommit: 'entry_update',
  SecretDiscard: 'entry_update',
  KbWrite: 'entry_update',
  KbLog: 'entry_update',
  KbVerify: 'entry_update',
  KbArchive: 'entry_update',
  KbImportNotes: 'entry_update',
  CredentialDelete: 'entry_delete',
};

function actionOf(record: ActionRecord): TeamAction | null {
  // A credential read is always-ask only when it reveals the value.
  if (record.request === 'CredentialGet') return record.tool_class === 'always-ask' ? 'entry_view' : null;
  return ACTIONS[record.request] ?? null;
}

export function teamAuditEventOf(record: ActionRecord): AuditEvent | null {
  if (record.result !== 'ran' || record.vault?.kind !== 'team') return null;
  const action = actionOf(record);
  if (action === null) return null;
  return {
    action,
    targetType: 'entry',
    targetId: record.asset?.id ?? undefined,
    targetName: record.asset?.name ?? undefined,
    teamVaultId: record.vault.id,
    details: {
      via: 'agent',
      agent: record.agent.name,
      agent_self_declared: record.agent.self_declared,
      tool: record.tool,
      approval: record.approval,
    },
  };
}
