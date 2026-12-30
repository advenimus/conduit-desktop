// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const socketPath = vi.hoisted(() => ({ current: '' }));
const state = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state.current } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => socketPath.current, isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true }), fullAutoAllowed: () => false }));

const { startIpcServer, stopIpcServer } = await import('../server.js');
const { oneOpenVault } = await import('./one-open-vault.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const HELPER_CLIENT = path.join(here, '..', '..', '..', 'mcp', 'src', 'ipc-client.ts');
// Loaded by path: the electron build may not compile files from mcp/src.
const { ConduitClient } = (await import(HELPER_CLIENT)) as { ConduitClient: { connect(): Promise<{ entryList(): Promise<unknown> }> } };

let dir = '';

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-link-e2e-'));
  socketPath.current = path.join(dir, 'conduit.sock');
  const vault = { isUnlocked: () => true, listEntries: () => [], getEntryMeta: () => ({ name: 'e', config: {} }) };
  state.current = {
    vault,
    openVaults: oneOpenVault(vault),
    mcpConnections: new Map(),
    terminalManager: { listSessions: () => [], isAgentTerminal: () => false },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    sessionDrivers: { isTakenOver: () => false },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
  };
  process.env.CONDUIT_SOCKET_PATH = socketPath.current;
  await startIpcServer();
});

afterAll(() => {
  stopIpcServer();
  delete process.env.CONDUIT_SOCKET_PATH;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('the agent helper and the app on one agent link', () => {
  it('prove the link key to each other and complete a request', async () => {
    const client = await ConduitClient.connect();
    await expect(client.entryList()).resolves.toMatchObject({ entries: [] });
  });

  it('stop working together once the app stops listening and takes its link away', async () => {
    const client = await ConduitClient.connect();
    stopIpcServer();
    await expect(client.entryList()).rejects.toThrow('Conduit app is not running');
    await startIpcServer();
    await expect(client.entryList()).resolves.toMatchObject({ entries: [] });
  });
});
