// @vitest-environment node
// A Codex chat's tool approval reads the answers given after a restart, as a Claude chat's does: the
// call Codex makes again after Continue runs on the answer, with no second question.
import { afterEach, describe, expect, it } from 'vitest';
import { codexToolApproval } from '../app-codex-chats.js';
import { ApprovalQueue } from '../../../approval-queue.js';
import { chatApprovals } from '../../../chats/chat-approvals.js';
import { restartAnswers } from '../../../chats/restart-answers.js';

const CHAT = { id: 'codex-chat-restart', name: 'Set up the VPN' };
const VAULT = { id: 'vault-a', name: 'Personal' };
const INPUT = { selector: '#save' };

afterEach(() => {
  chatApprovals.end(CHAT.id);
  restartAnswers.drop(CHAT.id);
});

describe("a Codex chat's call again after a restart", () => {
  it('runs on the answer the user gave to the question asked again, without asking twice', async () => {
    const queue = new ApprovalQueue();
    chatApprovals.begin(CHAT.id, 'ask', () => {});
    restartAnswers.carry(CHAT.id, { tool: 'web_click', input: INPUT, vaultId: VAULT.id, kind: 'normal' }, { choice: 'once' });
    const approval = codexToolApproval(() => ({
      describe: (tool) => ({ kind: 'ask', toolClass: 'act', vault: VAULT, targetId: null, assetId: null, detail: { type: 'tool_call', tool, tool_class: 'act', target: null, summary: null } }),
      asksItself: () => false,
      queue,
    }))('token-codex-restart', () => CHAT, () => {});
    const result = await approval.canUseTool('mcp__conduit__web_click', INPUT, { signal: new AbortController().signal, toolUseID: 'item-2', requestId: 'r-2' } as never);
    expect(result).toEqual({ behavior: 'allow', updatedInput: INPUT });
    expect(queue.listPending()).toEqual([]);
  });
});
