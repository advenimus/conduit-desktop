// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { kindsOf, outcomeOf, wasAsked, searchText } from '../activity-kinds.js';
import { buildActionRecord, type ActionFacts, type ActionRecord } from '../action-record.js';

function record(over: Partial<ActionFacts> = {}): ActionRecord {
  return buildActionRecord({
    id: 'r', at: 1, durationMs: 1, userId: 'u', caller: 'conduit', agentName: 'Claude', requestType: 'TerminalExecute', toolClass: 'act',
    vault: { id: 'v', name: 'Work', kind: 'personal' }, asset: { id: 'e', name: 'web-01', session_id: null }, summary: 'df -h',
    approvals: [], outcome: { type: 'Success', payload: null }, ...over,
  });
}
const phone = (r: ActionRecord): ActionRecord => ({ ...r, agent: { caller: 'remote', name: 'Pocket', self_declared: false }, tool: 'chat.send', request: 'chat.send' });

describe('what kind of action a record is', () => {
  it('is a tool call by default', () => {
    expect(kindsOf(record(), false)).toEqual(['tool']);
  });

  it('is about secrets for credential and secret tools, and for a reveal or a typed secret', () => {
    expect(kindsOf(record({ requestType: 'CredentialGet' }), false)).toEqual(['secret']);
    expect(kindsOf(record({ requestType: 'SecretRotate' }), false)).toEqual(['secret']);
    expect(kindsOf({ ...record(), request: 'credential_read', tool: 'credential_read' }, false)).toEqual(['secret']);
    const typed = record({ approvals: [{ kind: 'answer', choice: 'once', asked: { kind: 'always_ask', about: 'type_secret', mode: null } }] });
    expect(kindsOf(typed, false)).toEqual(['secret']);
  });

  it('is about memory and schedules for their tools', () => {
    expect(kindsOf(record({ requestType: 'MemorySave' }), false)).toEqual(['memory']);
    expect(kindsOf(record({ requestType: 'ScheduledChatCreate' }), false)).toEqual(['schedule']);
  });

  it('is also a schedule action when a scheduled chat did it', () => {
    expect(kindsOf(record(), true)).toEqual(['tool', 'schedule']);
  });

  it("is a phone's action when a paired phone sent it", () => {
    expect(kindsOf(phone(record()), false)).toEqual(['phone']);
  });
});

describe('how an action ended', () => {
  it('reads the result in plain outcomes', () => {
    expect(outcomeOf(record())).toBe('allowed');
    expect(outcomeOf(record({ outcome: { type: 'Error', payload: { code: 'APPROVAL_DENIED' } } }))).toBe('denied');
    expect(outcomeOf(record({ outcome: { type: 'Error', payload: { code: 'VAULT_LOCKED' } } }))).toBe('blocked');
    expect(outcomeOf(record({ outcome: 'threw' }))).toBe('failed');
  });

  it('was asked when the user was asked, whatever they answered', () => {
    expect(wasAsked(record())).toBe(false);
    expect(wasAsked(record({ approvals: [{ kind: 'mode', mode: 'full_auto' }] }))).toBe(false);
    expect(wasAsked(record({ approvals: [{ kind: 'answer', choice: 'once', asked: { kind: 'normal', about: 'tool_call', mode: 'ask' } }] }))).toBe(true);
    expect(wasAsked(record({ approvals: [{ kind: 'answer', choice: 'deny' }], outcome: { type: 'Error', payload: { code: 'APPROVAL_DENIED' } } }))).toBe(true);
  });
});

describe('the text search looks in', () => {
  it('the tool, the action, the asset, the vault, the agent, the chat and the error', () => {
    const r = { ...record({ chat: { id: 'c', name: 'Patch the web servers', provider: 'claude' } }), error_code: 'TERMINAL_ERROR' };
    const text = searchText(r, null);
    for (const part of ['terminal_execute', 'df -h', 'web-01', 'work', 'claude', 'patch the web', 'terminal_error']) expect(text).toContain(part);
  });

  it("a phone's chat by the title the chat has now", () => {
    expect(searchText(phone(record()), 'Morning check')).toContain('morning check');
  });
});
