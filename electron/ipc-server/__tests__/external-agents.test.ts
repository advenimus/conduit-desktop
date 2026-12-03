// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { callerOf, conduitNameOf } from '../external-agents.js';
import { AgentSessionTokens } from '../../services/agent-session-tokens.js';

describe('who a request comes from', () => {
  it('is a chat, a terminal chat or an outside program, by the session token it carries', () => {
    const tokens = new AgentSessionTokens();
    const chat = tokens.forNewAgent().env.CONDUIT_AGENT_TOKEN;
    const terminal = tokens.forTerminalChat('Codex terminal chat').env.CONDUIT_AGENT_TOKEN;
    expect([chat, terminal, 'not-a-token', undefined].map((token) => callerOf({ token }, { tokens }))).toEqual(['conduit', 'terminal', 'outside', 'outside']);
    expect([chat, terminal, 'not-a-token'].map((token) => conduitNameOf({ token }, { tokens }))).toEqual([null, 'Codex terminal chat', null]);
  });
});
