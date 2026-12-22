// An answer the user gave, after a restart, to a question that was waiting covers the agent's next
// call of that same tool on that same input in that vault, once, so the user is not asked twice.
import { describe, expect, it } from 'vitest';
import { RestartAnswers, type RestartCall } from '../restart-answers.js';

const CALL: RestartCall = { tool: 'web_click', input: { connection_id: 's1', selector: '#save', at: { x: 1, y: 2 } }, vaultId: 'vault-a', kind: 'normal' };

describe('an answer carried over a restart', () => {
  it('covers the same call once, then never again', () => {
    const answers = new RestartAnswers();
    answers.carry('chat-1', CALL, { choice: 'once' });
    expect(answers.take('chat-1', CALL)).toEqual({ choice: 'once' });
    expect(answers.take('chat-1', CALL)).toBeNull();
  });

  it('matches the input whatever order its fields come in', () => {
    const answers = new RestartAnswers();
    answers.carry('chat-1', CALL, { choice: 'deny', note: 'not now' });
    const reordered = { ...CALL, input: { at: { y: 2, x: 1 }, selector: '#save', connection_id: 's1' } };
    expect(answers.take('chat-1', reordered)).toEqual({ choice: 'deny', note: 'not now' });
  });

  it('covers nothing else: another chat, tool, input, vault or kind of question', () => {
    const answers = new RestartAnswers();
    answers.carry('chat-1', CALL, { choice: 'once' });
    expect(answers.take('chat-2', CALL)).toBeNull();
    expect(answers.take('chat-1', { ...CALL, tool: 'web_type' })).toBeNull();
    expect(answers.take('chat-1', { ...CALL, input: { ...(CALL.input as object), selector: '#delete' } })).toBeNull();
    expect(answers.take('chat-1', { ...CALL, input: { connection_id: 's1', selector: '#save' } })).toBeNull();
    expect(answers.take('chat-1', { ...CALL, input: { ...(CALL.input as object), extra: true } })).toBeNull();
    expect(answers.take('chat-1', { ...CALL, input: { connection_id: 's1', selector: '#save', at: { x: 1, y: 3 } } })).toBeNull();
    expect(answers.take('chat-1', { ...CALL, vaultId: 'vault-b' })).toBeNull();
    expect(answers.take('chat-1', { ...CALL, kind: 'always_ask' })).toBeNull();
    expect(answers.take('chat-1', CALL)).toEqual({ choice: 'once' });
  });

  it('covers a risky command only for the same text: an entry edited since asks again', () => {
    const answers = new RestartAnswers();
    const saved: RestartCall = { tool: 'command_execute', input: { entry_id: 'e1' }, vaultId: 'vault-a', kind: 'always_ask', riskyText: 'rm old.txt' };
    answers.carry('chat-1', saved, { choice: 'once' });
    expect(answers.take('chat-1', { ...saved, riskyText: 'rm -rf /srv' })).toBeNull();
    expect(answers.take('chat-1', { ...saved, riskyText: null })).toBeNull();
    expect(answers.take('chat-1', saved)).toEqual({ choice: 'once' });
  });

  it('tells arrays from objects and keeps their order', () => {
    const answers = new RestartAnswers();
    answers.carry('chat-1', { ...CALL, input: { keys: ['a', 'b'] } }, { choice: 'once' });
    expect(answers.take('chat-1', { ...CALL, input: { keys: ['b', 'a'] } })).toBeNull();
    expect(answers.take('chat-1', { ...CALL, input: { keys: { 0: 'a', 1: 'b' } } })).toBeNull();
    expect(answers.take('chat-1', { ...CALL, input: { keys: ['a', 'b'] } })).toEqual({ choice: 'once' });
  });

  it('takes only the answer that covers the call, leaving the chat\'s others', () => {
    const answers = new RestartAnswers();
    const other = { ...CALL, tool: 'web_type' };
    answers.carry('chat-1', CALL, { choice: 'once' });
    answers.carry('chat-1', other, { choice: 'deny', note: null });
    expect(answers.take('chat-1', other)).toEqual({ choice: 'deny', note: null });
    expect(answers.take('chat-1', CALL)).toEqual({ choice: 'once' });
  });

  it('tells apart inputs whose values read alike once joined, and takes empty values', () => {
    const answers = new RestartAnswers();
    answers.carry('chat-1', { ...CALL, input: { n: [1, 2], empty: null } }, { choice: 'once' });
    expect(answers.take('chat-1', { ...CALL, input: { n: [12], empty: null } })).toBeNull();
    expect(answers.take('chat-1', { ...CALL, input: { n: [1, 2], empty: null } })).toEqual({ choice: 'once' });
  });

  it('keeps each answer of a chat apart, and drops them all when told', () => {
    const answers = new RestartAnswers();
    const other = { ...CALL, tool: 'web_type' };
    answers.carry('chat-1', CALL, { choice: 'once' });
    answers.carry('chat-1', other, { choice: 'deny', note: null });
    answers.carry('chat-2', CALL, { choice: 'once' });
    answers.drop('chat-1');
    expect(answers.take('chat-1', CALL)).toBeNull();
    expect(answers.take('chat-1', other)).toBeNull();
    expect(answers.take('chat-2', CALL)).toEqual({ choice: 'once' });
  });

  it('keeps the answer as given, not a copy the caller can change', () => {
    const answers = new RestartAnswers();
    const input = { selector: '#save' };
    answers.carry('chat-1', { ...CALL, input }, { choice: 'once' });
    input.selector = '#delete';
    expect(answers.take('chat-1', { ...CALL, input: { selector: '#delete' } })).toBeNull();
    expect(answers.take('chat-1', { ...CALL, input: { selector: '#save' } })).toEqual({ choice: 'once' });
  });
});
