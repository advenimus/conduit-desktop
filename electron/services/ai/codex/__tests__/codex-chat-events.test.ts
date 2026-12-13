import { describe, expect, it } from 'vitest';
import { chatEventsFor } from '../codex-chat-events.js';

const T = { threadId: 't1', turnId: 'u1' };
const toolItem = (over: Record<string, unknown>) => ({
  type: 'mcpToolCall', id: 'exec-1', server: 'conduit_app', tool: 'entry_list', status: 'inProgress', arguments: { vault: 'Home' }, result: null, error: null, ...over,
});
const turn = (over: Record<string, unknown>) => ({ threadId: 't1', turn: { id: 'u1', items: [], status: 'completed', error: null, ...over } });

describe('what a Codex chat shows for each thing Codex sends', () => {
  it('a reply arrives as text in order', () => {
    expect(chatEventsFor('item/agentMessage/delta', { ...T, itemId: 'm1', delta: 'Hello ' })).toEqual([{ type: 'text_delta', text: 'Hello ' }]);
    expect(chatEventsFor('item/agentMessage/delta', { ...T, itemId: 'm1', delta: '' })).toEqual([]);
  });

  it('the finished reply message adds nothing, its text already streamed', () => {
    expect(chatEventsFor('item/completed', { ...T, item: { type: 'agentMessage', id: 'm1', text: 'Hello there' } })).toEqual([]);
  });

  it('reasoning shows as thinking', () => {
    expect(chatEventsFor('item/started', { ...T, item: { type: 'reasoning', id: 'r1' } })).toEqual([{ type: 'thinking' }]);
  });

  it('the reasoning summary arrives as thinking text, its parts apart', () => {
    const delta = (summaryIndex: number, d: string) => ({ ...T, itemId: 'r1', summaryIndex, delta: d });
    expect(chatEventsFor('item/reasoning/summaryTextDelta', delta(0, 'Look at '))).toEqual([{ type: 'thinking_delta', text: 'Look at ' }]);
    expect(chatEventsFor('item/reasoning/summaryTextDelta', delta(0, ''))).toEqual([]);
    expect(chatEventsFor('item/reasoning/summaryPartAdded', { ...T, itemId: 'r1', summaryIndex: 0 })).toEqual([]);
    expect(chatEventsFor('item/reasoning/summaryPartAdded', { ...T, itemId: 'r1', summaryIndex: 1 })).toEqual([{ type: 'thinking_delta', text: '\n\n' }]);
  });

  it('a tool call shows its name and input, then its result', () => {
    expect(chatEventsFor('item/started', { ...T, item: toolItem({}) })).toEqual([
      { type: 'tool_call', id: 'exec-1', name: 'entry_list', input: { vault: 'Home' } },
    ]);
    expect(
      chatEventsFor('item/completed', { ...T, item: toolItem({ status: 'completed', result: { content: [{ type: 'text', text: 'saved: hello' }, { type: 'text', text: 'second' }] } }) }),
    ).toEqual([{ type: 'tool_result', id: 'exec-1', output: 'saved: hello\nsecond', isError: false }]);
  });

  it('a tool call that returned a screenshot shows it with the result', () => {
    const content = [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }, { type: 'text', text: '{"width":800}' }];
    expect(chatEventsFor('item/completed', { ...T, item: toolItem({ status: 'completed', result: { content } }) })).toEqual([
      { type: 'tool_result', id: 'exec-1', output: '{"width":800}', isError: false, images: [{ kind: 'image', mediaType: 'image/png', data: 'AAAA' }] },
    ]);
  });

  it('a refused or failed tool call shows its error', () => {
    expect(chatEventsFor('item/completed', { ...T, item: toolItem({ status: 'failed', error: { message: 'user rejected MCP tool call' } }) })).toEqual([
      { type: 'tool_result', id: 'exec-1', output: 'user rejected MCP tool call', isError: true },
    ]);
  });

  it('a finished turn ends the turn', () => {
    expect(chatEventsFor('turn/completed', turn({}))).toEqual([{ type: 'turn_ended', outcome: 'done' }]);
    expect(chatEventsFor('turn/completed', turn({ status: 'interrupted' }))).toEqual([{ type: 'turn_ended', outcome: 'done' }]);
  });

  it('a failed turn ends with its error', () => {
    expect(chatEventsFor('turn/completed', turn({ status: 'failed', error: { message: 'The model is overloaded.', codexErrorInfo: 'serverOverloaded' } }))).toEqual([
      { type: 'turn_ended', outcome: 'error', message: 'Codex could not finish this reply.', detail: 'The model is overloaded.' },
    ]);
  });

  it('a turn that fails on the sign-in says how to sign in, without the provider\'s own words', () => {
    const failed = turn({
      status: 'failed',
      error: { message: 'Your access token could not be refreshed because your refresh token was already used. Please log out and sign in again.', codexErrorInfo: 'unauthorized' },
    });
    expect(chatEventsFor('turn/completed', failed)).toEqual([
      { type: 'turn_ended', outcome: 'error', message: 'Codex is not signed in, or its sign-in has ended. Sign in by running `codex login` in a terminal, then send the message again.' },
    ]);
  });

  it('things a chat does not show add nothing', () => {
    for (const method of ['thread/status/changed', 'turn/started', 'mcpServer/startupStatus/updated', 'thread/tokenUsage/updated', 'account/rateLimits/updated', 'error']) {
      expect(chatEventsFor(method, { ...T })).toEqual([]);
    }
    expect(chatEventsFor('item/started', { ...T, item: { type: 'userMessage', id: 'x' } })).toEqual([]);
    expect(chatEventsFor('item/started', { ...T })).toEqual([]);
  });
});
