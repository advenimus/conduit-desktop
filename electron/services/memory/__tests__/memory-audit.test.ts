// @vitest-environment node
// An agent's memory change in a team vault, as the team audit log gets it (spec M4.6).
import { describe, expect, it } from 'vitest';
import { memoryAuditEvent } from '../memory-audit.js';
import type { MemoryChange } from '../memory-model.js';

const TEAM = { id: 'tv-1', name: 'Acme Ops' };
const TEXT = 'Restart servers only after 6 pm';
const agent = { name: 'Claude', approval: 'mode_full_auto' as const };

describe("an agent's memory change in the team audit log", () => {
  it('is an agent change to an entry named "Memory", with the agent, the tool and the approval, and no memory text', () => {
    const saved: MemoryChange = { action: 'saved', vault: TEAM, memory_id: 'm1', text: TEXT, at: '2026-12-12T15:00:00.000Z' };

    const event = memoryAuditEvent(saved, agent);

    expect(event).toEqual({
      action: 'entry_create',
      targetType: 'entry',
      targetId: 'm1',
      targetName: 'Memory',
      teamVaultId: 'tv-1',
      details: { via: 'agent', agent: 'Claude', agent_self_declared: false, tool: 'memory_save', approval: 'mode_full_auto' },
    });
  });

  it('logs an edit as a change and a forget as a delete, never with the text before or after', () => {
    const edited: MemoryChange = { action: 'edited', vault: TEAM, memory_id: 'm1', text: TEXT, at: 'x', before: 'Restart servers only after 8 pm' };
    const forgotten: MemoryChange = { action: 'forgotten', vault: TEAM, memory_id: 'm1', text: TEXT, about: 'vault', author: { kind: 'agent', name: 'Codex', person: 'Sam' } };

    expect(memoryAuditEvent(edited, agent)).toMatchObject({ action: 'entry_update', targetName: 'Memory', details: { tool: 'memory_save' } });
    expect(memoryAuditEvent(forgotten, agent)).toMatchObject({ action: 'entry_delete', targetName: 'Memory', details: { tool: 'memory_forget' } });
    for (const change of [edited, forgotten]) expect(JSON.stringify(memoryAuditEvent(change, agent))).not.toMatch(/Restart|pm|Sam/);
  });
});
