// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { chatDenialRecord } from '../chat-denial.js';
import { parseActionRecord } from '../action-record.js';

const CALL = {
  chat: { id: 'chat-1', name: 'Patch the web servers' },
  provider: 'claude' as const,
  agentName: 'Claude',
  tool: 'terminal_execute',
  toolClass: 'act' as const,
  vault: { id: 'vault-a', name: 'Northwind IT' },
  target: 'web-01',
  targetId: 'session-1',
  answer: { kind: 'answer', choice: 'deny', asked: { kind: 'normal', about: 'tool_call', mode: 'ask' }, by: { via: 'phone', phone: 'Pocket', verified: false } } as const,
};

describe("a chat's denied tool call as an action record", () => {
  it('names the chat, its provider, the vault, the asset, the question and who said no', () => {
    const record = chatDenialRecord(CALL, { id: 'r1', at: 5, userId: 'u1', vaultKind: 'team', scrub: () => null });
    expect(record).toEqual({
      v: 1,
      id: 'r1',
      at: 5,
      duration_ms: 0,
      user_id: 'u1',
      agent: { caller: 'conduit', name: 'Claude', self_declared: false },
      chat_id: 'chat-1',
      chat_name: 'Patch the web servers',
      provider: 'claude',
      tool: 'terminal_execute',
      request: 'terminal_execute',
      tool_class: 'act',
      vault: { id: 'vault-a', name: 'Northwind IT', kind: 'team' },
      asset: { id: null, name: 'web-01', session_id: null },
      summary: null,
      result: 'denied',
      error_code: 'APPROVAL_DENIED',
      approval: 'denied',
      asked: { kind: 'normal', about: 'tool_call', mode: 'ask' },
      answered_by: { via: 'phone', phone: 'Pocket', verified: false },
    });
    expect(parseActionRecord(JSON.parse(JSON.stringify(record)))).toEqual(record);
  });

  it('names no asset when the call names none', () => {
    expect(chatDenialRecord({ ...CALL, target: null }, { id: 'r', at: 1, userId: null, vaultKind: 'personal', scrub: () => null }).asset).toBeNull();
  });

  it("keeps the chat's name with its secrets masked and the open vaults' values scrubbed", () => {
    const call = { ...CALL, chat: { id: 'chat-1', name: 'Use !!hunter22!! on Tr0ub4dor web-01' } };
    const scrub = () => (text: string) => text.replace('Tr0ub4dor', '[secret]');
    expect(chatDenialRecord(call, { id: 'r', at: 1, userId: null, vaultKind: 'personal', scrub }).chat_name).toBe('Use [SECRET_1] on [secret] web-01');
  });

  it('leaves the chat name out when it cannot be scrubbed', () => {
    const scrub = () => () => {
      throw new Error('vault closed');
    };
    expect(chatDenialRecord(CALL, { id: 'r', at: 1, userId: null, vaultKind: 'personal', scrub }).chat_name).toBeNull();
  });
});
