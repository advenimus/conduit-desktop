// @vitest-environment node
// Starting a chat checks the user's own Claude Code or Codex first, and Settings
// asks for each provider's install and sign-in status.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppState } from '../../services/state.js';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
const saved = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, writes: 0 }));
const install = vi.hoisted(() => ({ current: {} as Record<string, unknown>, asked: [] as string[] }));

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  app: { isPackaged: false, getAppPath: () => '/app' },
  shell: { openExternal: vi.fn() },
}));
vi.mock('../settings.js', () => ({
  readSettings: () => saved.settings,
  writeSettings: (s: Record<string, unknown>) => {
    saved.settings = s;
    saved.writes++;
  },
}));
vi.mock('../../ipc-server/server.js', () => ({ getSocketPath: () => '/tmp/conduit.sock' }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => '/tmp/conduit-data', getEnvConfig: () => ({ environment: 'preview' }) }));
vi.mock('../../services/ai/agent-working-dir.js', () => ({ resolveAgentWorkingDir: () => ({ cwd: '/tmp/agent', usedManagedAgentDir: false }) }));
vi.mock('../../services/ai/providers/provider-check.js', () => ({
  findInstall: async (program: string) => {
    install.asked.push(program);
    return install.current;
  },
  checkProvider: async (program: string, options: { signIn: boolean }) => ({ program, name: program === 'claude' ? 'Claude' : 'Codex', signInAsked: options.signIn }),
}));

const { registerEngineHandlers } = await import('../engine.js');

const createSession = vi.fn(async () => ({ id: 's-1', engineType: 'claude-code', createdAt: 'now' }));
registerEngineHandlers({
  engineManager: { setMcpServerPath: vi.fn(), setMcpGateCheck: vi.fn(), initializeAll: () => new Promise(() => {}), createSession },
  mcpGatekeeper: { isAllowed: () => true },
  getMainWindow: () => null,
} as unknown as AppState);

const NEWER = { path: '/x/claude', version: '2.2.0', env: {}, chatStart: { allowed: true, note: 'Claude Code 2.2.0 is newer than the version Conduit was tested with (2.1.335).' } };

beforeEach(() => {
  saved.settings = {};
  saved.writes = 0;
  install.asked = [];
  createSession.mockClear();
});

describe('starting a chat checks the provider program first', () => {
  it('refuses a too-old version with the plain message and starts no session', async () => {
    install.current = { path: '/x/claude', version: '2.1.300', env: {}, chatStart: { allowed: false, message: 'Conduit needs Claude Code 2.1.335 or newer, and this computer has 2.1.300.' } };
    await expect(handlers.get('engine_create_session')!(null, { engineType: 'claude-code' })).rejects.toThrow('Conduit needs Claude Code 2.1.335 or newer, and this computer has 2.1.300.');
    expect(install.asked).toEqual(['claude']);
    expect(createSession).not.toHaveBeenCalled();
  });

  it('checks Codex for a Codex chat', async () => {
    install.current = { path: '/x/codex', version: '0.173.0', env: {}, chatStart: { allowed: true } };
    await handlers.get('engine_create_session')!(null, { engineType: 'codex' });
    expect(install.asked).toEqual(['codex']);
  });

  it('starts on a newer version and hands back its note the first time only', async () => {
    install.current = NEWER;
    const first = (await handlers.get('engine_create_session')!(null, { engineType: 'claude-code' })) as Record<string, unknown>;
    expect(first.versionNote).toBe(NEWER.chatStart.note);
    expect(saved.settings.provider_version_notes_shown).toEqual(['claude@2.2.0']);
    const second = (await handlers.get('engine_create_session')!(null, { engineType: 'claude-code' })) as Record<string, unknown>;
    expect(second).not.toHaveProperty('versionNote');
    expect(saved.writes).toBe(1);
  });

  it('starts on the tested version with no note', async () => {
    install.current = { path: '/x/claude', version: '2.1.335', env: {}, chatStart: { allowed: true } };
    expect(await handlers.get('engine_create_session')!(null, { engineType: 'claude-code' })).toEqual({ id: 's-1', engineType: 'claude-code', createdAt: 'now' });
    expect(saved.writes).toBe(0);
  });
});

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
  });
});
