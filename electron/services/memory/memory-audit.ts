/**
 * An agent's memory change in a team vault goes to the team audit log as an agent change to an
 * entry named "Memory" (spec M4.6), like other agent changes there. The memory's text never does.
 */

import type { AuditEvent } from '../audit.js';
import type { RecordedApproval } from '../action-log/action-record.js';
import { MEMORY_NAME, type MemoryChange } from './memory-model.js';

type OneChange = Exclude<MemoryChange, { action: 'tidied' }>;

const ACTIONS: Readonly<Record<OneChange['action'], { action: string; tool: string }>> = {
  saved: { action: 'entry_create', tool: 'memory_save' },
  edited: { action: 'entry_update', tool: 'memory_save' },
  forgotten: { action: 'entry_delete', tool: 'memory_forget' },
};

/** One event per memory the change touched; a tidy gives each of its parts as memory_tidy. */
export function memoryAuditEvents(change: MemoryChange, agent: { name: string; approval: RecordedApproval }): AuditEvent[] {
  const event = (one: OneChange, tool?: string): AuditEvent => {
    const mapped = ACTIONS[one.action];
    return {
      action: mapped.action,
      targetType: 'entry',
      targetId: one.memory_id,
      targetName: MEMORY_NAME,
      teamVaultId: one.vault.id,
      details: { via: 'agent', agent: agent.name, agent_self_declared: false, tool: tool ?? mapped.tool, approval: agent.approval },
    };
  };
  if (change.action !== 'tidied') return [event(change)];
  const parts = [...change.merged.flatMap((m) => (m.edit ? [m.edit, ...m.absorbed] : m.absorbed)), ...change.dropped];
  return parts.map((part) => event(part, 'memory_tidy'));
}
