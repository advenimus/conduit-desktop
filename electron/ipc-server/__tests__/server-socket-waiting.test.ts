// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const socketPath = vi.hoisted(() => ({ current: '' }));
const state = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state.current } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => socketPath.current, isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true }) }));

const { startIpcServer, stopIpcServer } = await import('../server.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');

const queue = new ApprovalQueue();
const written: string[] = [];

beforeAll(async () => {
  socketPath.current = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-wait-')), 'conduit.sock');
  const vault = { isUnlocked: () => true, listEntries: () => [], getEntryMeta: () => ({ name: 'e', config: {} }) };
  state.current = {
    approvalQueue: queue,
    vault,
    currentVaultPath: '/vaults/work.conduit',
    openVaults: { list: () => [], get: () => null },
    teamVaultManager: { getActiveVaultId: () => null, getActiveVaultName: () => null },
    getActiveVault: () => vault,
    mcpConnections: new Map(),
    terminalManager: { listSessions: () => [], isAgentTerminal: () => false, write: (id: string) => written.push(id) },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    webManager: { listSessions: () => [] },
  };
  await startIpcServer();
});

afterAll(() => stopIpcServer());

/** Sends one request as an external agent; resolves each line the app writes back as it comes. */
function send(request: Record<string, unknown>) {
  const socket = net.createConnection(socketPath.current);
  socket.setEncoding('utf8');
  const lines: Array<Record<string, unknown>> = [];
  let data = '';
  socket.on('data', (chunk) => {
    data += chunk;
    let i: number;
    while ((i = data.indexOf('\n')) !== -1) {
      lines.push(JSON.parse(data.slice(0, i)));
      data = data.slice(i + 1);
    }
  });
  socket.on('connect', () => socket.write(`${JSON.stringify({ ...request, agent: { id: 'a', pid: 1, client: 'claude-code' } })}\n`));
  return { socket, lines };
}

describe('a call that waits for the user, over the socket', () => {
  it('tells the agent it waits, then sends the answer once the user allows it', async () => {
    const { socket, lines } = send({ type: 'TerminalWrite', payload: { session_id: 's1', data: [120] } });
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    await vi.waitFor(() => expect(lines).toEqual([{ type: 'Waiting' }]));
    queue.answer(queue.listPending()[0].request_id, { choice: 'once' });
    await vi.waitFor(() => expect(lines).toEqual([{ type: 'Waiting' }, { type: 'Success', payload: { success: true } }]));
    expect(written).toEqual(['s1']);
    socket.destroy();
  });

  it('sends no waiting line for a call that asks nothing', async () => {
    const { socket, lines } = send({ type: 'EntryList', payload: {} });
    await vi.waitFor(() => expect(lines).toHaveLength(1));
    expect(lines[0].type).toBe('Success');
    socket.destroy();
  });

  it('takes the question down, and runs nothing, when the agent disconnects while it waits', async () => {
    written.length = 0;
    const { socket } = send({ type: 'TerminalWrite', payload: { session_id: 's2', data: [120] } });
    await vi.waitFor(() => expect(queue.listPending()).toHaveLength(1));
    socket.destroy();
    await vi.waitFor(() => expect(queue.listPending()).toEqual([]));
    expect(written).toEqual([]);
  });
});
