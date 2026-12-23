// @vitest-environment node
// Settings asks for each provider's install and sign-in status, and the MCP setup dialog for where
// Conduit's tool server is.
import { describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../services/state.js';
import { McpServerPath } from '../../services/ai/mcp-server-path.js';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
const gate = vi.hoisted(() => ({ allowed: true }));

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  app: { isPackaged: false, getAppPath: () => '/app' },
  shell: { openExternal: vi.fn() },
}));
vi.mock('../../ipc-server/server.js', () => ({ getSocketPath: () => '/tmp/conduit.sock' }));
vi.mock('../../services/ai/providers/provider-check.js', () => ({
  checkProvider: async (program: string, options: { signIn: boolean }) => ({ program, name: program === 'claude' ? 'Claude' : 'Codex', signInAsked: options.signIn }),
}));

const { registerEngineHandlers } = await import('../engine.js');

const mcpServerPath = new McpServerPath();
registerEngineHandlers({ mcpServerPath, mcpGatekeeper: { isAllowed: () => gate.allowed } } as unknown as AppState);

describe('provider status for Settings', () => {
  it('answers for Claude and Codex, keyed by engine, asking about the sign-in only when told to', async () => {
    expect(await handlers.get('provider_status')!(null)).toEqual({
      'claude-code': { program: 'claude', name: 'Claude', signInAsked: false },
      codex: { program: 'codex', name: 'Codex', signInAsked: false },
    });
    expect(await handlers.get('provider_status')!(null, { signIn: true })).toEqual({
      'claude-code': { program: 'claude', name: 'Claude', signInAsked: true },
      codex: { program: 'codex', name: 'Codex', signInAsked: true },
    });
    expect(await handlers.get('provider_status')!(null, { signInFor: 'claude-code' })).toEqual({
      'claude-code': { program: 'claude', name: 'Claude', signInAsked: true },
      codex: { program: 'codex', name: 'Codex', signInAsked: false },
    });
  });
});

describe("Conduit's tool server for the chats' providers", () => {
  it('is handed out only while MCP access is allowed', async () => {
    gate.allowed = true;
    expect(mcpServerPath.get()).not.toBeNull();
    expect(await handlers.get('engine_get_socket_path')!(null)).toBe('/tmp/conduit.sock');
    gate.allowed = false;
    expect(mcpServerPath.get()).toBeNull();
    expect(await handlers.get('engine_get_socket_path')!(null)).toBeNull();
    expect(await handlers.get('engine_get_mcp_launch')!(null)).toBeNull();
  });
});
