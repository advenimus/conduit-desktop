// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AGENT_TOKEN_ENV, AgentSessionTokens } from '../agent-session-tokens.js';

describe('agent session tokens', () => {
  it('accepts a token it issued and nothing else', () => {
    const tokens = new AgentSessionTokens();
    const token = tokens.issue();
    expect(tokens.isValid(token)).toBe(true);
    expect(tokens.isValid(`${token}x`)).toBe(false);
    expect(tokens.isValid('')).toBe(false);
    expect(tokens.isValid(undefined)).toBe(false);
    expect(tokens.isValid(null)).toBe(false);
    expect(tokens.isValid(42)).toBe(false);
    expect(tokens.isValid({ token })).toBe(false);
  });

  it('issues a different, hard to guess token each time', () => {
    const tokens = new AgentSessionTokens();
    const a = tokens.issue();
    const b = tokens.issue();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('no longer accepts a token once its agent has ended', () => {
    const tokens = new AgentSessionTokens();
    const ended = tokens.issue();
    const running = tokens.issue();
    tokens.revoke(ended);
    expect(tokens.isValid(ended)).toBe(false);
    expect(tokens.isValid(running)).toBe(true);
  });

  it('does not accept a token issued by another run of the app', () => {
    const earlier = new AgentSessionTokens().issue();
    expect(new AgentSessionTokens().isValid(earlier)).toBe(false);
  });

  it('is handed to agents in the CONDUIT_AGENT_TOKEN variable', () => {
    expect(AGENT_TOKEN_ENV).toBe('CONDUIT_AGENT_TOKEN');
  });

  it('gives an agent being started its token as an environment variable, ended by release', () => {
    const tokens = new AgentSessionTokens();
    const launch = tokens.forNewAgent();
    expect(Object.keys(launch.env)).toEqual(['CONDUIT_AGENT_TOKEN']);
    expect(tokens.isValid(launch.env.CONDUIT_AGENT_TOKEN)).toBe(true);
    launch.release();
    expect(tokens.isValid(launch.env.CONDUIT_AGENT_TOKEN)).toBe(false);
  });
});
