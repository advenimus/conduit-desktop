/**
 * Tokens that mark an agent Conduit started itself, so its MCP calls are never counted as an
 * external agent's. Each agent gets its own token in an environment variable when Conduit starts
 * it; the token stops working when that agent ends or the app quits.
 */

import { randomBytes } from 'node:crypto';

export const AGENT_TOKEN_ENV = 'CONDUIT_AGENT_TOKEN';

const TOKEN_BYTES = 32;

export class AgentSessionTokens {
  private readonly live = new Set<string>();

  issue(): string {
    const token = randomBytes(TOKEN_BYTES).toString('hex');
    this.live.add(token);
    return token;
  }

  revoke(token: string): void {
    this.live.delete(token);
  }

  isValid(raw: unknown): boolean {
    return typeof raw === 'string' && this.live.has(raw);
  }

  /** A token for an agent Conduit is about to start: add `env` to its environment, call `release` when it ends. */
  forNewAgent(): AgentLaunchToken {
    const token = this.issue();
    return { env: { [AGENT_TOKEN_ENV]: token }, release: () => this.revoke(token) };
  }
}

export interface AgentLaunchToken {
  readonly env: Readonly<Record<string, string>>;
  readonly release: () => void;
}

export const agentSessionTokens = new AgentSessionTokens();
