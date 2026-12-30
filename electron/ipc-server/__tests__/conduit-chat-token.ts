import type { ApprovalMode } from '../../services/ai/approval-mode.js';
import { agentSessionTokens } from '../../services/agent-session-tokens.js';
import { chatApprovals } from '../../services/chats/chat-approvals.js';
import { toolCallPasses } from '../../services/chats/tool-call-passes.js';

chatApprovals.followFullAutoSetting(() => true);

let next = 0;

/** A session token of one of Conduit's own chats, with its approvals in place as a running chat has them. */
export function conduitChatToken(mode: ApprovalMode = 'full_auto'): { token: string; end(): void } {
  const chat = { id: `test-chat-${++next}`, name: 'Test chat' };
  const token = agentSessionTokens.issue();
  const book = toolCallPasses.register(token, () => chat);
  chatApprovals.begin(chat.id, mode, () => {});
  return {
    token,
    end() {
      book.release();
      chatApprovals.end(chat.id);
      agentSessionTokens.revoke(token);
    },
  };
}
