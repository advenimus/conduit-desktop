// @vitest-environment node
// A Claude chat runs on the user's own Claude Code, found by the install check, with the hand-built
// environment; never on a copy shipped inside the Agent SDK.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { isPackaged: true } }));
vi.mock('../../../env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', getEnvConfig: () => ({ environment: 'preview' }) }));
vi.mock('../../instructions.js', () => ({ getClaudeCodeAppend: () => '' }));
const install = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../../providers/provider-check.js', () => ({ findInstall: async () => install.current }));

const { ClaudeCodeEngine } = await import('../claude-code-engine.js');

const USER_INSTALL = { path: '/Users/sam/.local/bin/claude', env: { HOME: '/Users/sam', PATH: '/usr/bin:/bin' }, chatStart: { allowed: true } };

type Options = Record<string, unknown>;

function engineWith(messages: Array<Record<string, unknown>>, account: unknown = {}) {
  const engine = new ClaudeCodeEngine({ getMcpServerPath: () => null } as never);
  const calls: Options[] = [];
  (engine as unknown as { queryFn: unknown }).queryFn = (args: { options: Options }) => {
    calls.push(args.options);
    const queue = [...messages];
    return {
      next: async () => (queue.length > 0 ? { done: false, value: queue.shift() } : { done: true, value: undefined }),
      close: () => {},
      supportedModels: async () => [],
      accountInfo: async () => account,
    };
  };
  return { engine, calls };
}

beforeEach(() => {
  install.current = USER_INSTALL;
});

describe("a Claude chat on the user's own Claude Code", () => {
  it('starts the found program with the hand-built environment and no spawn of its own', async () => {
    const { engine, calls } = engineWith([{ type: 'result', session_id: 's-1' }]);
    const session = await engine.createSession();
    await engine.sendMessage(session.id, 'hello', () => {});
    expect(calls).toHaveLength(1);
    expect(calls[0].pathToClaudeCodeExecutable).toBe('/Users/sam/.local/bin/claude');
    expect(calls[0].env).toEqual({ HOME: '/Users/sam', PATH: '/usr/bin:/bin' });
    expect(calls[0]).not.toHaveProperty('spawnClaudeCodeProcess');
  });

  it('lists models through the found program too', async () => {
    const { engine, calls } = engineWith([]);
    await engine.getAvailableModels(true);
    expect(calls[0].pathToClaudeCodeExecutable).toBe('/Users/sam/.local/bin/claude');
  });

  it('starts nothing and says why when the install check refuses the chat', async () => {
    install.current = { path: '/Users/sam/.local/bin/claude', env: {}, chatStart: { allowed: false, message: 'Conduit needs Claude Code 2.1.335 or newer.' } };
    const { engine, calls } = engineWith([]);
    const session = await engine.createSession();
    const events: unknown[] = [];
    await engine.sendMessage(session.id, 'hello', (e) => events.push(e));
    expect(calls).toHaveLength(0);
    expect(events).toContainEqual({ type: 'error', message: 'Conduit needs Claude Code 2.1.335 or newer.' });
    expect(await engine.isAvailable()).toBe(false);
    expect(await engine.getAvailableModels(true)).toEqual([]);
  });

  it("shows the sign-in method from the chat's start-up", async () => {
    const { engine } = engineWith(
      [{ type: 'system', subtype: 'init', apiKeySource: 'none' }, { type: 'result', session_id: 's-1', credential_expires_at: '2026-12-31T00:00:00.000Z' }],
      { apiProvider: 'firstParty', subscriptionType: 'max', email: 'sam@example.com' },
    );
    const session = await engine.createSession();
    const events: Array<{ type: string; label?: string }> = [];
    await engine.sendMessage(session.id, 'hello', (e) => events.push(e));
    const shown = events.filter((e) => e.type === 'sign_in');
    expect(shown.at(-1)).toEqual({ type: 'sign_in', label: 'Claude subscription' });
    expect(JSON.stringify(events)).not.toContain('sam@example.com');
  });
});
