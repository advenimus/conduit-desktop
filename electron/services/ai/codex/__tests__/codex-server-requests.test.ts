import { describe, expect, it } from 'vitest';
import { answerServerRequest } from '../codex-server-requests.js';

const elicitation = {
  threadId: 't1',
  mode: 'form',
  message: 'Allow the conduit_app MCP server to run tool "entry_delete"?',
  _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: 'entry_delete' },
};

describe('answers to the questions Codex asks a chat', () => {
  it('a tool call is declined, and the chat says which tool and why', () => {
    const answer = answerServerRequest('mcpServer/elicitation/request', elicitation);
    expect(answer.reply).toEqual({ result: { action: 'decline', content: null, _meta: null } });
    expect(answer.notice).toBe('Codex asked to use the tool "entry_delete". Conduit cannot ask you about tool calls in this chat, so it said no.');
  });

  it('a tool call with no readable tool name still gets a notice', () => {
    const unnamed = 'Codex asked to use a tool. Conduit cannot ask you about tool calls in this chat, so it said no.';
    for (const meta of [undefined, null, 'mcp_tool_call', { tool_name: '' }, { tool_name: 7 }, { tool_name: null }]) {
      const answer = answerServerRequest('mcpServer/elicitation/request', { threadId: 't1', _meta: meta });
      expect(answer.reply).toEqual({ result: { action: 'decline', content: null, _meta: null } });
      expect(answer.notice).toBe(unnamed);
    }
  });

  it('a file change is always declined', () => {
    const answer = answerServerRequest('item/fileChange/requestApproval', { threadId: 't1', itemId: 'i1' });
    expect(answer.reply).toEqual({ result: { decision: 'decline' } });
    expect(answer.notice).toBe('Codex asked to change files on this computer. Conduit chats never change files, so it said no.');
  });

  it('a command is declined', () => {
    const answer = answerServerRequest('item/commandExecution/requestApproval', { threadId: 't1', itemId: 'i1' });
    expect(answer.reply).toEqual({ result: { decision: 'decline' } });
    expect(answer.notice).toBe('Codex asked to run a command on this computer. Conduit chats never run commands here, so it said no.');
  });

  it('a request for more permissions grants none', () => {
    const answer = answerServerRequest('item/permissions/requestApproval', { threadId: 't1' });
    expect(answer.reply).toEqual({ result: { permissions: {}, scope: 'turn' } });
    expect(answer.notice).toBe('Codex asked for more access on this computer. Conduit chats never give it more, so it said no.');
  });

  it('anything else gets an error, so no chat waits for an answer that never comes', () => {
    for (const method of ['account/chatgptAuthTokens/refresh', 'item/tool/call', 'item/tool/requestUserInput', 'applyPatchApproval', 'execCommandApproval', 'attestation/generate']) {
      const answer = answerServerRequest(method, {});
      expect(answer.reply).toEqual({ error: { code: -32601, message: `Conduit does not answer "${method}"` } });
      expect(answer.notice).toBeNull();
    }
  });
});
