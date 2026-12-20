import { describe, expect, it } from 'vitest';
import { matchToolCall, readToolApproval, toolCallReply } from '../codex-tool-requests.js';

/** The shape Codex 0.173 sent for a tool approval (recordings), on Conduit's server name. */
const request = (over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) => ({
  threadId: 't1',
  turnId: 'turn-1',
  serverName: 'conduit_app',
  environmentId: null,
  mode: 'form',
  _meta: {
    codex_approval_kind: 'mcp_tool_call',
    tool_name: 'entry_update_notes',
    tool_description: 'Change the notes of an entry.',
    tool_params: { entry_id: 'e1', notes: 'patched' },
    tool_params_display: [],
    ...meta,
  },
  message: 'Allow the conduit_app MCP server to run tool "entry_update_notes"?',
  requestedSchema: { type: 'object', properties: {} },
  ...over,
});

const OTHER = 'Codex asked to use a tool Conduit does not know, so it said no.';

describe('a tool approval Codex asks a chat', () => {
  it('names the Conduit tool and its input', () => {
    expect(readToolApproval(request(), 'conduit_app')).toEqual({ kind: 'tool', tool: 'entry_update_notes', input: { entry_id: 'e1', notes: 'patched' } });
  });

  it('takes a call with no input as an empty input', () => {
    expect(readToolApproval(request({}, { tool_params: undefined }), 'conduit_app')).toEqual({ kind: 'tool', tool: 'entry_update_notes', input: {} });
    expect(readToolApproval(request({}, { tool_params: null }), 'conduit_app')).toEqual({ kind: 'tool', tool: 'entry_update_notes', input: {} });
  });

  it('is refused when it is not about Conduit\'s own server in this chat', () => {
    expect(readToolApproval(request({ serverName: 'tmux' }), 'conduit_app')).toEqual({ kind: 'refused', notice: OTHER });
    expect(readToolApproval(request({ serverName: 'conduit_app' }), 'conduit_app_2')).toEqual({ kind: 'refused', notice: OTHER });
    expect(readToolApproval(request(), null)).toEqual({ kind: 'refused', notice: OTHER });
    expect(readToolApproval(request({ serverName: undefined }), 'conduit_app')).toEqual({ kind: 'refused', notice: OTHER });
    expect(readToolApproval(request({ serverName: null }), null)).toEqual({ kind: 'refused', notice: OTHER });
  });

  it('is refused when it is not a tool approval (a server\'s own question, or a link to open)', () => {
    expect(readToolApproval(request({}, { codex_approval_kind: 'something_else' }), 'conduit_app')).toEqual({ kind: 'refused', notice: OTHER });
    expect(readToolApproval(request({ _meta: null }), 'conduit_app')).toEqual({ kind: 'refused', notice: OTHER });
    expect(readToolApproval(request({ _meta: 'mcp_tool_call' }), 'conduit_app')).toEqual({ kind: 'refused', notice: OTHER });
    expect(readToolApproval(request({ mode: 'url' }), 'conduit_app')).toEqual({ kind: 'refused', notice: OTHER });
  });

  it('is refused when the tool or its input cannot be read', () => {
    for (const meta of [{ tool_name: '' }, { tool_name: 7 }, { tool_name: undefined }, { tool_params: ['e1'] }, { tool_params: 'e1' }]) {
      expect(readToolApproval(request({}, meta), 'conduit_app'), JSON.stringify(meta)).toEqual({ kind: 'refused', notice: OTHER });
    }
  });
});

describe('the answer to a tool approval', () => {
  it('is accept or decline only, never a choice Codex would remember', () => {
    expect(toolCallReply(true)).toEqual({ result: { action: 'accept', content: null, _meta: null } });
    expect(toolCallReply(false)).toEqual({ result: { action: 'decline', content: null, _meta: null } });
  });
});

describe('the tool call a question is about', () => {
  const running = [
    { id: 'call-1', server: 'conduit_app', tool: 'entry_info', input: { entry_id: 'e1' } },
    { id: 'call-2', server: 'conduit_app', tool: 'entry_update_notes', input: { entry_id: 'e1', notes: 'a' } },
    { id: 'call-3', server: 'conduit_app', tool: 'entry_update_notes', input: { notes: 'b', entry_id: 'e2' } },
  ];

  it('is the running call of the same server, tool and input, keys in any order', () => {
    expect(matchToolCall(running, new Set(), 'conduit_app', 'entry_update_notes', { entry_id: 'e2', notes: 'b' })).toBe('call-3');
    expect(matchToolCall(running, new Set(), 'conduit_app', 'entry_info', { entry_id: 'e1' })).toBe('call-1');
  });

  it('is none when no running call matches, or the match was asked about already', () => {
    expect(matchToolCall(running, new Set(), 'conduit_app', 'entry_info', { entry_id: 'e2' })).toBeNull();
    expect(matchToolCall(running, new Set(), 'tmux', 'entry_info', { entry_id: 'e1' })).toBeNull();
    expect(matchToolCall(running, new Set(), 'conduit_app', 'entry_list', {})).toBeNull();
    expect(matchToolCall(running, new Set(), 'conduit_app', 'credential_delete', { entry_id: 'e1' })).toBeNull();
    expect(matchToolCall(running, new Set(['call-1']), 'conduit_app', 'entry_info', { entry_id: 'e1' })).toBeNull();
  });

  it('tells nested input apart', () => {
    const nested = [{ id: 'n1', server: 's', tool: 't', input: { a: { b: [1, 2] } } }];
    expect(matchToolCall(nested, new Set(), 's', 't', { a: { b: [1, 2] } })).toBe('n1');
    expect(matchToolCall(nested, new Set(), 's', 't', { a: { b: [2, 1] } })).toBeNull();
    expect(matchToolCall(nested, new Set(), 's', 't', { a: { b: [1, 2], c: null } })).toBeNull();
    const listed = [{ id: 'l1', server: 's', tool: 't', input: { hosts: [{ name: 'web', port: 22 }] } }];
    expect(matchToolCall(listed, new Set(), 's', 't', { hosts: [{ port: 22, name: 'web' }] })).toBe('l1');
  });
});
