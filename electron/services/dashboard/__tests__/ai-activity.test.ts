// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { aiActivityFrom, aiActivityItemOf } from '../ai-activity.js';
import { buildActionRecord, type ActionFacts } from '../../action-log/action-record.js';

function record(over: Partial<ActionFacts> = {}) {
  return buildActionRecord({
    id: 'r', at: Date.UTC(2026, 8, 29, 10), durationMs: 42, userId: null, caller: 'outside', agentName: 'Claude Code',
    requestType: 'TerminalExecute', toolClass: 'act', vault: null, asset: { id: 'entry-1', name: 'web-01', session_id: 'sess-1' },
    summary: 'ls /secret-host', approvals: [], outcome: { type: 'Success', payload: null }, ...over,
  });
}

describe('AI activity on Home, from the agent activity log', () => {
  it('shows only the tool, outcome, time, duration and ids', () => {
    expect(aiActivityItemOf(record())).toEqual({
      at: '2026-09-29T10:00:00.000Z', tool: 'terminal_execute', outcome: 'success', durationMs: 42, entryId: 'entry-1', sessionId: 'sess-1',
    });
  });

  it('maps each result to the card\'s outcomes', () => {
    const outcome = (code: string | null) => aiActivityItemOf(record({ outcome: code ? { type: 'Error', payload: { code } } : 'threw' }))?.outcome;
    expect([outcome('TERMINAL_ERROR'), outcome(null), outcome('APPROVAL_DENIED'), outcome('VAULT_LOCKED')])
      .toEqual(['error', 'error', 'access_denied', 'access_denied']);
  });

  it('drops a request no tool sends, and ids that are not id-shaped', () => {
    expect(aiActivityItemOf(record({ requestType: 'NotARealRequest' }))).toBeNull();
    expect(aiActivityItemOf(record({ asset: { id: 'web 01.example', name: null, session_id: null } }))).toMatchObject({ entryId: null, sessionId: null });
    expect(aiActivityItemOf(record({ asset: null }))).toMatchObject({ entryId: null, sessionId: null });
  });

  it('says there is no activity yet when the log has none to show', () => {
    expect(aiActivityFrom([])).toEqual({ items: [], logFound: false });
    expect(aiActivityFrom([record(), record({ requestType: 'NotARealRequest' })])).toMatchObject({ logFound: true, items: [{ tool: 'terminal_execute' }] });
  });
});
