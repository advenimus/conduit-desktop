// @vitest-environment node
// An agent's memory change in a team vault, as the team audit log gets it (spec M4.6).
import { describe, expect, it } from 'vitest';
import { memoryAuditEvents } from '../memory-audit.js';
import type { MemoryChange } from '../memory-model.js';

const TEAM = { id: 'tv-1', name: 'Acme Ops' };
const TEXT = 'Restart servers only after 6 pm';
const agent = { name: 'Claude', approval: 'mode_full_auto' as const };

describe("an agent's memory change in the team audit log", () => {
  it('is an agent change to an entry named "Memory", with the agent, the tool and the approval, and no memory text', () => {
    const saved: MemoryChange = { action: 'saved', vault: TEAM, memory_id: 'm1', text: TEXT, at: '2026-12-12T15:00:00.000Z' };

    const events = memoryAuditEvents(saved, agent);

    expect(events).toEqual([{
      action: 'entry_create',
      targetType: 'entry',
      targetId: 'm1',
      targetName: 'Memory',
      teamVaultId: 'tv-1',
      details: { via: 'agent', agent: 'Claude', agent_self_declared: false, tool: 'memory_save', approval: 'mode_full_auto' },
    }]);
  });

  it('logs an edit as a change and a forget as a delete, never with the text before or after', () => {
    const edited: MemoryChange = { action: 'edited', vault: TEAM, memory_id: 'm1', text: TEXT, at: 'x', before: 'Restart servers only after 8 pm' };
    const forgotten: MemoryChange = { action: 'forgotten', vault: TEAM, memory_id: 'm1', text: TEXT, about: 'vault', author: { kind: 'agent', name: 'Codex', person: 'Sam' } };

    expect(memoryAuditEvents(edited, agent)).toMatchObject([{ action: 'entry_update', targetName: 'Memory', details: { tool: 'memory_save' } }]);
    expect(memoryAuditEvents(forgotten, agent)).toMatchObject([{ action: 'entry_delete', targetName: 'Memory', details: { tool: 'memory_forget' } }]);
    for (const change of [edited, forgotten]) expect(JSON.stringify(memoryAuditEvents(change, agent))).not.toMatch(/Restart|pm|Sam/);
  });

  it('logs a tidy as each change it made, in its own vault, as memory_tidy', () => {
    const OTHER = { id: 'tv-2', name: 'Beta' };
    const gone = (id: string, vault = TEAM): MemoryChange & { action: 'forgotten' } => ({ action: 'forgotten', vault, memory_id: id, text: TEXT, about: 'vault', author: { kind: 'agent', name: 'Claude' } });
    const tidied: MemoryChange = {
      action: 'tidied',
      merged: [
        { vault: TEAM, memory_id: 'm1', text: TEXT, edit: { action: 'edited', vault: TEAM, memory_id: 'm1', text: TEXT, at: 'x', before: 'old' }, absorbed: [gone('m2')] },
        { vault: TEAM, memory_id: 'm3', text: TEXT, edit: null, absorbed: [gone('m4')] },
      ],
      dropped: [gone('m5', OTHER)],
    };

    const events = memoryAuditEvents(tidied, agent);

    expect(events.map((e) => [e.action, e.targetId, e.teamVaultId, e.targetName, e.details?.tool])).toEqual([
      ['entry_update', 'm1', 'tv-1', 'Memory', 'memory_tidy'],
      ['entry_delete', 'm2', 'tv-1', 'Memory', 'memory_tidy'],
      ['entry_delete', 'm4', 'tv-1', 'Memory', 'memory_tidy'],
      ['entry_delete', 'm5', 'tv-2', 'Memory', 'memory_tidy'],
    ]);
    expect(JSON.stringify(events)).not.toMatch(/Restart|old/);
  });
});
