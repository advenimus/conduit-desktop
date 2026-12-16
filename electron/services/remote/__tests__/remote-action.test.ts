// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseActionRecord } from '../../action-log/action-record.js';
import { remoteActionRecord } from '../remote-action.js';

const entry = { remoteName: "Sam's iPhone", request: 'chat.send', chatId: 'c1', result: 'ran' as const, errorCode: null, at: 10, durationMs: 3 };

describe("a paired phone's request in the action log", () => {
  it('names the phone as the one who acted, marked as a paired phone and not self-declared, with the chat', () => {
    const record = remoteActionRecord(entry, { id: 'rec-1', userId: 'user-1' });
    expect(record).toEqual({
      v: 1,
      id: 'rec-1',
      at: 10,
      duration_ms: 3,
      user_id: 'user-1',
      agent: { caller: 'remote', name: "Sam's iPhone", self_declared: false },
      chat_id: 'c1',
      tool: 'chat.send',
      request: 'chat.send',
      tool_class: null,
      vault: null,
      asset: null,
      summary: null,
      result: 'ran',
      error_code: null,
      approval: 'none_needed',
      chat_name: null,
      provider: null,
      asked: null,
      answered_by: null,
    });
    expect(parseActionRecord(JSON.parse(JSON.stringify(record)))).toEqual(record);
  });

  it('names a phone with no name as a paired phone, keeps names short, and keeps a refusal with its code', () => {
    const long = 'x'.repeat(100);
    const record = remoteActionRecord({ ...entry, remoteName: null, request: 'session.take_over', chatId: null, result: 'refused', errorCode: 'UNKNOWN_REQUEST' }, { id: 'r', userId: 'u' });
    expect(record.agent.name).toBe('Paired phone');
    expect([record.result, record.error_code, record.approval]).toEqual(['refused', 'UNKNOWN_REQUEST', 'not_asked']);
    expect(remoteActionRecord({ ...entry, remoteName: long }, { id: 'r', userId: 'u' }).agent.name).toHaveLength(64);
    expect(parseActionRecord(JSON.parse(JSON.stringify(record)))).toEqual(record);
  });

  it('records a question answered from the phone with the choice it was answered with, as the desktop shows choices', () => {
    const answered = (answer: 'once' | 'asset_in_chat' | 'deny') =>
      remoteActionRecord({ ...entry, request: 'question.answer', answer }, { id: 'r', userId: 'u' });
    expect(answered('once').approval).toBe('once');
    expect(answered('asset_in_chat').approval).toBe('asset_in_chat');
    expect(answered('deny').approval).toBe('denied');
    expect([answered('once').tool, answered('once').result]).toEqual(['question.answer', 'ran']);
    expect(parseActionRecord(JSON.parse(JSON.stringify(answered('deny'))))).toEqual(answered('deny'));
  });

  it('keeps the request to a record name however long it came, so the record reads back', () => {
    const record = remoteActionRecord({ ...entry, request: 'r'.repeat(1000) }, { id: 'r', userId: 'u' });
    expect([record.tool.length, record.request.length]).toEqual([64, 64]);
    expect(parseActionRecord(JSON.parse(JSON.stringify(record)))).toEqual(record);
  });
});
