import { owningChat, type SessionOrigin } from '../services/session-record.js';

/** The renderer event that gives a session an agent opened its tab. */
export const AGENT_TAB_EVENT = 'session:mcp-created';

export interface AgentTabEvent {
  readonly sessionId: string;
  readonly type: string;
  readonly title: string;
  readonly host?: string;
  readonly port?: number;
  /** The chat that owns the session, whose tab holds it as a sub-tab; null for an outside agent's. */
  readonly chatId: string | null;
}

export function agentTabEvent(
  session: { sessionId: string; type: string; title: string; host?: string; port?: number },
  origin: SessionOrigin,
): AgentTabEvent {
  return { ...session, chatId: owningChat({ origin })?.id ?? null };
}
