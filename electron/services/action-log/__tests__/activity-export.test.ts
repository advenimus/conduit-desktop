// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { activityCsv, activityJson, EXPORT_COLUMNS } from '../activity-export.js';
import { pageOfActivity } from '../action-log-query.js';
import { buildActionRecord } from '../action-record.js';

const record = buildActionRecord({
  id: 'r1', at: Date.UTC(2026, 11, 13, 9, 30), durationMs: 40, userId: 'u', caller: 'conduit', agentName: 'Claude', requestType: 'TerminalExecute',
  toolClass: 'act', vault: { id: '/v/w.conduit', name: 'Work, main', kind: 'personal' }, asset: { id: 'e1', name: '=web "01"', session_id: 's1' },
  summary: 'echo ***', chat: { id: 'c1', name: 'Fix it', provider: 'claude' },
  approvals: [{ kind: 'answer', choice: 'once', asked: { kind: 'always_ask', about: 'type_secret', mode: 'ask' }, by: { via: 'phone', phone: 'Pocket', verified: true } }],
  outcome: { type: 'Success', payload: null },
});
const filter = { vaultId: null, agent: null, provider: null, outcome: null, asked: false, kind: null, chatId: null, search: '', offset: 0, limit: 10 };
const [item] = pageOfActivity([record], filter, { userId: 'u', openVaultIds: new Set(['/v/w.conduit']) }).items;

describe('exporting agent activity', () => {
  it('writes a CSV with a header row and one row per action', () => {
    const lines = activityCsv([item]).trim().split('\r\n');
    expect(lines[0]).toBe(EXPORT_COLUMNS.join(','));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('2026-12-13T09:30:00.000Z');
    expect(lines[1]).toContain('"Work, main"');
    expect(lines[1]).toContain('Allowed once');
    expect(lines[1]).toContain('"You, on Pocket, with Face ID, Touch ID or the passcode"');
  });

  it('keeps a cell from being read as a formula, and quotes what needs quoting', () => {
    expect(activityCsv([item])).toContain(`"'=web ""01"""`);
  });

  it('writes JSON with the same records, as they are kept', () => {
    const parsed = JSON.parse(activityJson([item], 5)) as { exported_at: string; records: Array<{ id: string; summary: string }> };
    expect(parsed.exported_at).toBe(new Date(5).toISOString());
    expect(parsed.records.map((r) => [r.id, r.summary])).toEqual([['r1', 'echo ***']]);
  });
});
