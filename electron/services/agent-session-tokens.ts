/**
 * Tokens that mark an agent Conduit started itself, so its MCP calls are never counted as an
 * external agent's. Each agent gets its own token in an environment variable when Conduit starts
 * it; the token stops working when that agent ends or the app quits.
 */

import { randomBytes } from 'node:crypto';

export const AGENT_TOKEN_ENV = 'CONDUIT_AGENT_TOKEN';

const TOKEN_BYTES = 32;

/**
 * Who holds a token. A native chat's tool calls are approved inside the chat. A terminal chat runs
 * the provider's own program, which Conduit cannot see inside, so its calls are approved like an
 * external agent's, under the name Conduit gave it.
 */
export type TokenHolder = { readonly kind: 'chat' } | { readonly kind: 'terminal'; readonly name: string };

const CHAT: TokenHolder = { kind: 'chat' };

export class AgentSessionTokens {
  private readonly live = new Map<string, TokenHolder>();

  issue(holder: TokenHolder = CHAT): string {
    const token = randomBytes(TOKEN_BYTES).toString('hex');
    this.live.set(token, holder);
    return token;
  }

  revoke(token: string): void {
    this.live.delete(token);
  }

  isValid(raw: unknown): boolean {
    return this.holderOf(raw) !== null;
  }

  /** The holder of a live token; null for anything else. */
  holderOf(raw: unknown): TokenHolder | null {
    return typeof raw === 'string' ? (this.live.get(raw) ?? null) : null;
  }

  /** A token for an agent Conduit is about to start: add `env` to its environment, call `release` when it ends. */
  forNewAgent(): AgentLaunchToken {
    return this.launch(CHAT);
  }

  /** A token for a terminal chat Conduit is about to start, named as its questions and log show it. */
  forTerminalChat(name: string): AgentLaunchToken {
    return this.launch({ kind: 'terminal', name });
  }

  private launch(holder: TokenHolder): AgentLaunchToken {
    const token = this.issue(holder);
    return { env: { [AGENT_TOKEN_ENV]: token }, release: () => this.revoke(token) };
  }
}

export interface AgentLaunchToken {
  readonly env: Readonly<Record<string, string>>;
  readonly release: () => void;
}

export const agentSessionTokens = new AgentSessionTokens();
