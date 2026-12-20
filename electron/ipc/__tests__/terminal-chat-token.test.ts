// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0' },
  BrowserWindow: class {},
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  dialog: {},
  shell: {},
}));

const release = vi.fn();
const createAgentTerminal = vi.fn();
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ terminalManager: { createAgentTerminal } }) },
}));
vi.mock('../settings.js', () => ({ readSettings: () => ({}) }));
vi.mock('../../ipc-server/server.js', () => ({ getSocketPath: () => '/tmp/x.sock' }));
vi.mock('../../services/ssh/resolve-auth.js', () => ({ resolveSshAuth: () => ({}), resolveSshAuthSystem: () => ({}) }));
vi.mock('../../services/ai/terminal-chat-launch.js', () => ({
  terminalChatLaunch: async () => ({ command: '/bin/claude', args: [], env: {}, release }),
}));
vi.mock('../../services/ai/providers/provider-check.js', () => ({ findInstall: async () => ({}) }));
vi.mock('../../services/ai/agent-working-dir.js', () => ({
  resolveAgentWorkingDir: ({ explicitCwd }: { explicitCwd?: string }) => ({ cwd: explicitCwd ?? '/tmp', usedManagedAgentDir: false }),
}));

const { registerTerminalHandlers } = await import('../terminal.js');

const create = () => handlers.get('agent_terminal_create')!({}, { engineType: 'claude-code', cwd: '/work' });

beforeEach(() => {
  handlers.clear();
  release.mockReset();
  createAgentTerminal.mockReset();
  registerTerminalHandlers();
});

describe('agent_terminal_create', () => {
  it('hands the token to the program, which ends it when it exits', async () => {
    createAgentTerminal.mockReturnValue('term-1');
    expect(await create()).toBe('term-1');
    expect(createAgentTerminal).toHaveBeenCalledWith(expect.objectContaining({ onExit: release }));
    expect(release).not.toHaveBeenCalled();
  });

  it('ends the chat token when the program cannot start, since no exit will', async () => {
    createAgentTerminal.mockImplementation(() => {
      throw new Error('spawn failed');
    });
    await expect(create()).rejects.toThrow('spawn failed');
    expect(release).toHaveBeenCalledTimes(1);
  });
});
