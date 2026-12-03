// @vitest-environment node
// A Claude chat in the chat panel is an agent Conduit started itself: its Conduit MCP server gets a
// session token, which stops working once the chat's subprocess ends.
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { isPackaged: false } }));
vi.mock('../../../env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', getEnvConfig: () => ({ environment: 'preview' }) }));
vi.mock('../../instructions.js', () => ({ getClaudeCodeAppend: () => '' }));
vi.mock('../../providers/provider-check.js', () => ({
  findInstall: async () => ({ path: '/Users/sam/.local/bin/claude', env: { HOME: '/Users/sam' }, chatStart: { allowed: true } }),
}));

const { ClaudeCodeEngine } = await import('../claude-code-engine.js');
const { agentSessionTokens } = await import('../../../agent-session-tokens.js');

type QueryOptions = { options: { mcpServers?: { conduit?: { env: Record<string, string> } } } };

describe('Claude chat engine session token', () => {
  it("hands the chat's MCP server a live token and ends it when the subprocess exits", async () => {
    const engine = new ClaudeCodeEngine({ getMcpServerPath: () => '/mcp/index.js' } as never);
    let token: string | undefined;
    let validWhileRunning: boolean | undefined;
    (engine as unknown as { queryFn: unknown }).queryFn = (args: QueryOptions) => {
      token = args.options.mcpServers?.conduit?.env.CONDUIT_AGENT_TOKEN;
      return {
        next: async () => {
          validWhileRunning = agentSessionTokens.isValid(token);
          return { done: true, value: undefined };
        },
        close: () => {},
        supportedModels: async () => [],
        accountInfo: async () => ({}),
      };
    };
    const session = await engine.createSession();
    await engine.sendMessage(session.id, 'hello', () => {});

    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(validWhileRunning).toBe(true);
    expect(agentSessionTokens.isValid(token)).toBe(false);
  });

  it('ends the token when the chat subprocess fails to start', async () => {
    const engine = new ClaudeCodeEngine({ getMcpServerPath: () => '/mcp/index.js' } as never);
    let token: string | undefined;
    (engine as unknown as { queryFn: unknown }).queryFn = (args: QueryOptions) => {
      token = args.options.mcpServers?.conduit?.env.CONDUIT_AGENT_TOKEN;
      throw new Error('spawn failed');
    };
    const session = await engine.createSession();
    await engine.sendMessage(session.id, 'hello', () => {}).catch(() => undefined);

    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(agentSessionTokens.isValid(token)).toBe(false);
  });
});
