/**
 * An agent's memory change in a team vault goes to the team audit log as an agent change to an
 * entry named "Memory" (spec M4.6), like other agent changes there. The memory's text never does.
 */

import type { AuditEvent } from '../audit.js';
import type { RecordedApproval } from '../action-log/action-record.js';
import { MEMORY_NAME, type MemoryChange } from './memory-model.js';

const ACTIONS: Readonly<Record<MemoryChange['action'], { action: string; tool: string }>> = {
  saved: { action: 'entry_create', tool: 'memory_save' },
  edited: { action: 'entry_update', tool: 'memory_save' },
  forgotten: { action: 'entry_delete', tool: 'memory_forget' },
};

export function memoryAuditEvent(change: MemoryChange, agent: { name: string; approval: RecordedApproval }): AuditEvent {
  const { action, tool } = ACTIONS[change.action];
  return {
    action,
    targetType: 'entry',
    targetId: change.memory_id,
    targetName: MEMORY_NAME,
    teamVaultId: change.vault.id,
    details: { via: 'agent', agent: agent.name, agent_self_declared: false, tool, approval: agent.approval },
  };
}
