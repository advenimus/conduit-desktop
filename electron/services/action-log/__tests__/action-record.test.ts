// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildActionRecord, parseActionRecord, type ActionFacts } from '../action-record.js';

const ok = { type: 'Success' as const, payload: { anything: 'Fake-Response-Value' } };
const err = (code: unknown, message = 'Fake-Error-Text') => ({ type: 'Error' as const, payload: { code, message } });

function facts(over: Partial<ActionFacts> = {}): ActionFacts {
  return {
    id: 'rec-1',
    at: 1_700_000_000_000,
    durationMs: 12,
    userId: 'user-1',
    caller: 'outside',
    agentName: 'Claude Code',
    requestType: 'TerminalExecute',
    toolClass: 'act',
    vault: { id: '/v/work.conduit', name: 'work', kind: 'personal' },
    asset: { id: 'e1', name: 'web-01', session_id: 's1' },
    summary: 'ls -la',
    approvals: [{ kind: 'mode', mode: 'full_auto' }],
    outcome: ok,
    ...over,
  };
}

describe('an action record', () => {
  it('holds who did what, where, the result and what allowed it', () => {
    expect(buildActionRecord(facts())).toEqual({
      v: 1,
      id: 'rec-1',
      at: 1_700_000_000_000,
      duration_ms: 12,
      user_id: 'user-1',
      agent: { caller: 'outside', name: 'Claude Code', self_declared: true },
      chat_id: null,
      tool: 'terminal_execute',
      request: 'TerminalExecute',
      tool_class: 'act',
      vault: { id: '/v/work.conduit', name: 'work', kind: 'personal' },
      asset: { id: 'e1', name: 'web-01', session_id: 's1' },
      summary: 'ls -la',
      result: 'ran',
      error_code: null,
      approval: 'mode_full_auto',
      chat_name: null,
      provider: null,
      asked: null,
      answered_by: null,
    });
  });

  it('names the chat that sent it, with its provider', () => {
    const record = buildActionRecord(facts({ caller: 'conduit', chat: { id: 'chat-1', name: 'Fix the disk', provider: 'codex' } }));
    expect([record.chat_id, record.chat_name, record.provider]).toEqual(['chat-1', 'Fix the disk', 'codex']);
  });

  it('says why it asked and who answered, from the answer that let it through', () => {
    const record = buildActionRecord(facts({
      approvals: [{
        kind: 'answer',
        choice: 'once',
        asked: { kind: 'always_ask', about: 'reveal', mode: 'ask_for_changes' },
        by: { via: 'phone', phone: 'Pocket', verified: true },
      }],
    }));
    expect([record.approval, record.asked, record.answered_by]).toEqual([
      'once',
      { kind: 'always_ask', about: 'reveal', mode: 'ask_for_changes' },
      { via: 'phone', phone: 'Pocket', verified: true },
    ]);
  });

  it('marks only an external agent\'s name as self-declared', () => {
    expect(buildActionRecord(facts({ caller: 'conduit', approvals: [] })).agent).toEqual({ caller: 'conduit', name: 'Claude Code', self_declared: false });
    expect(buildActionRecord(facts({ agentName: null })).agent).toEqual({ caller: 'outside', name: null, self_declared: true });
    expect(buildActionRecord(facts({ caller: 'terminal', agentName: 'Claude terminal chat' })).agent)
      .toEqual({ caller: 'terminal', name: 'Claude terminal chat', self_declared: false });
  });

  it('cuts a long self-declared name', () => {
    expect(buildActionRecord(facts({ agentName: 'n'.repeat(100) })).agent.name).toHaveLength(64);
  });

  it('names a request no tool sends by its request type, cut to 64 characters', () => {
    expect(buildActionRecord(facts({ requestType: 'SomethingNew' })).tool).toBe('SomethingNew');
    const long = buildActionRecord(facts({ requestType: 'R'.repeat(100) }));
    expect([long.tool.length, long.request.length]).toEqual([64, 64]);
  });

  describe('result', () => {
    it('is denied when the user said no', () => {
      expect(buildActionRecord(facts({ outcome: err('APPROVAL_DENIED'), approvals: [{ kind: 'answer', choice: 'deny' }] })))
        .toMatchObject({ result: 'denied', error_code: 'APPROVAL_DENIED', approval: 'denied' });
    });

    it('is refused when Conduit\'s rules stopped it before it ran', () => {
      for (const code of ['EXTERNAL_AGENTS_OFF', 'TIER_RESTRICTED', 'VAULT_LOCKED', 'SESSION_IN_USE', 'DESTINATION_CHANGED', 'CALLER_GONE', 'CHAT_ENDED']) {
        expect(buildActionRecord(facts({ outcome: err(code), approvals: [] }))).toMatchObject({ result: 'refused', error_code: code, approval: 'not_asked' });
      }
    });

    it('is failed when a part of it went out before its caller left', () => {
      expect(buildActionRecord(facts({ outcome: { type: 'Error', payload: { code: 'CHAT_ENDED', message: 'x', typed: 4 } } }))).toMatchObject({ result: 'failed', error_code: 'CHAT_ENDED' });
    });

    it('is failed for any other error, and when the request threw', () => {
      expect(buildActionRecord(facts({ outcome: err('TERMINAL_ERROR') }))).toMatchObject({ result: 'failed', error_code: 'TERMINAL_ERROR' });
      expect(buildActionRecord(facts({ outcome: 'threw' }))).toMatchObject({ result: 'failed', error_code: 'HANDLER_ERROR' });
    });

    it('keeps only a code-shaped error code and never the message', () => {
      const record = buildActionRecord(facts({ outcome: err('not a code: Fake-Leak') }));
      expect(record.error_code).toBe('UNKNOWN');
      expect(buildActionRecord(facts({ outcome: err('leak CODE') })).error_code).toBe('UNKNOWN');
      expect(buildActionRecord(facts({ outcome: err('CODE leak') })).error_code).toBe('UNKNOWN');
      expect(buildActionRecord(facts({ outcome: err(42) })).error_code).toBe('UNKNOWN');
      expect(buildActionRecord(facts({ outcome: { type: 'Error', payload: null } })).error_code).toBe('UNKNOWN');
      expect(JSON.stringify(buildActionRecord(facts({ outcome: err('X') })))).not.toContain('Fake-Error-Text');
      expect(JSON.stringify(buildActionRecord(facts()))).not.toContain('Fake-Response-Value');
    });
  });

  describe('approval', () => {
    it('is the last answer the user gave during the request', () => {
      expect(buildActionRecord(facts({ approvals: [{ kind: 'answer', choice: 'once' }] })).approval).toBe('once');
      expect(buildActionRecord(facts({ approvals: [{ kind: 'mode', mode: 'ask' }, { kind: 'answer', choice: 'asset_in_chat' }] })).approval).toBe('asset_in_chat');
    });

    it('is the mode when the mode let it run', () => {
      expect(buildActionRecord(facts({ approvals: [{ kind: 'mode', mode: 'ask_for_changes' }] })).approval).toBe('mode_ask_for_changes');
      expect(buildActionRecord(facts({ approvals: [{ kind: 'mode', mode: 'ask' }] })).approval).toBe('mode_ask');
    });

    it('is none needed when nothing asked and it was not refused', () => {
      expect(buildActionRecord(facts({ caller: 'conduit', approvals: [] })).approval).toBe('none_needed');
      expect(buildActionRecord(facts({ caller: 'conduit', approvals: [], outcome: err('TERMINAL_ERROR') })).approval).toBe('none_needed');
    });
  });
});

describe('reading a stored record back', () => {
  it('accepts what was written', () => {
    const record = buildActionRecord(facts());
    expect(parseActionRecord(JSON.parse(JSON.stringify(record)))).toEqual(record);
    const bare = buildActionRecord(facts({ vault: null, asset: null, summary: null, userId: null, agentName: null, toolClass: null }));
    expect(parseActionRecord(JSON.parse(JSON.stringify(bare)))).toEqual(bare);
  });

  it('accepts every result, approval, tool class and caller it writes', () => {
    const good = JSON.parse(JSON.stringify(buildActionRecord(facts())));
    const values = {
      result: ['ran', 'denied', 'failed', 'refused'],
      approval: ['none_needed', 'not_asked', 'once', 'asset_in_chat', 'denied', 'mode_ask', 'mode_ask_for_changes', 'mode_full_auto'],
      tool_class: ['look', 'act', 'always-ask', null],
    } as Record<string, unknown[]>;
    for (const [field, list] of Object.entries(values)) {
      for (const value of list) expect([field, value, parseActionRecord({ ...good, [field]: value })?.[field as 'result']]).toEqual([field, value, value]);
    }
    for (const caller of ['conduit', 'terminal', 'outside']) expect(parseActionRecord({ ...good, agent: { ...good.agent, caller } })?.agent.caller).toBe(caller);
  });

  it('reads a record written before chats, questions and answers were kept, with those as null', () => {
    const good = JSON.parse(JSON.stringify(buildActionRecord(facts())));
    const { chat_name: _c, provider: _p, asked: _a, answered_by: _b, ...older } = good;
    expect(parseActionRecord(older)).toMatchObject({ chat_name: null, provider: null, asked: null, answered_by: null });
  });

  it('reads back the chat, the question and the answer', () => {
    const record = buildActionRecord(facts({
      chat: { id: 'c', name: 'n', provider: 'claude' },
      approvals: [{ kind: 'answer', choice: 'deny', asked: { kind: 'normal', about: 'tool_call', mode: null }, by: { via: 'window', phone: null, verified: false } }],
    }));
    expect(parseActionRecord(JSON.parse(JSON.stringify(record)))).toEqual(record);
  });

  it('reads back the pairing link a phone answered on', () => {
    const record = buildActionRecord(facts({
      approvals: [{ kind: 'answer', choice: 'once', by: { via: 'phone', phone: 'Pocket', verified: true, linkId: 'link-1' } }],
    }));
    expect(parseActionRecord(JSON.parse(JSON.stringify(record)))?.answered_by).toEqual({ via: 'phone', phone: 'Pocket', verified: true, linkId: 'link-1' });
    expect(parseActionRecord({ ...JSON.parse(JSON.stringify(record)), answered_by: { via: 'phone', phone: 'Pocket', verified: true, linkId: 7 } })).toBeNull();
  });

  it('accepts text up to 400 characters and no longer', () => {
    const good = JSON.parse(JSON.stringify(buildActionRecord(facts())));
    expect(parseActionRecord({ ...good, summary: 's'.repeat(400) })?.summary).toHaveLength(400);
    expect(parseActionRecord({ ...good, summary: 's'.repeat(401) })).toBeNull();
  });

  it('refuses anything else', () => {
    const good = JSON.parse(JSON.stringify(buildActionRecord(facts())));
    const broken = [
      null, 'x', [], {},
      { ...good, v: 2 },
      { ...good, id: 7 },
      { ...good, at: 'now' },
      { ...good, at: Number.NaN },
      { ...good, duration_ms: '1' },
      { ...good, user_id: 3 },
      { ...good, agent: null },
      { ...good, agent: { ...good.agent, caller: 'someone' } },
      { ...good, agent: { ...good.agent, name: 1 } },
      { ...good, agent: { ...good.agent, self_declared: 'yes' } },
      { ...good, chat_id: 1 },
      { ...good, tool: null },
      { ...good, request: null },
      { ...good, tool_class: 'big' },
      { ...good, vault: { id: 'x', name: 'y', kind: 'shared' } },
      { ...good, vault: { id: 1, name: 'y', kind: 'team' } },
      { ...good, vault: { id: 'x', name: 2, kind: 'team' } },
      { ...good, vault: 'x' },
      { ...good, asset: { id: 1, name: null, session_id: null } },
      { ...good, asset: { id: null, name: 1, session_id: null } },
      { ...good, asset: { id: null, name: null, session_id: 1 } },
      { ...good, asset: 'x' },
      { ...good, summary: 1 },
      { ...good, result: 'maybe' },
      { ...good, error_code: 1 },
      { ...good, approval: 'sure' },
      { ...good, provider: 'gemini' },
      { ...good, chat_name: 5 },
      { ...good, asked: { kind: 'odd', about: 'tool_call', mode: null } },
      { ...good, asked: { kind: 'normal', about: 'peek', mode: null } },
      { ...good, asked: { kind: 'normal', about: 'reveal', mode: 'yolo' } },
      { ...good, answered_by: { via: 'email', phone: null, verified: false } },
      { ...good, answered_by: { via: 'phone', phone: 1, verified: false } },
      { ...good, answered_by: { via: 'phone', phone: null, verified: 'yes' } },
    ];
    for (const raw of broken) expect(parseActionRecord(raw)).toBeNull();
  });
});
