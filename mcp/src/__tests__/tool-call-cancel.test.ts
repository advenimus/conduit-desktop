// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { ConduitClient, runWithCallSignal } from '../ipc-client.js';
import { linkedApp } from './linked-app.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-cancel-'));
const socketPath = path.join(dir, 'conduit.sock');
let app: net.Server | null = null;

afterEach(async () => {
  await new Promise<void>((resolve) => (app ? app.close(() => resolve()) : resolve()));
  app = null;
  delete process.env.CONDUIT_SOCKET_PATH;
});

describe('an agent cancelling a tool call', () => {
  it('closes the connection of the app request the call is waiting on, as index.ts wires it', async () => {
    let closed = false;
    app = net.createServer(linkedApp(socketPath).wrap((socket) => {
      socket.on('close', () => { closed = true; });
      socket.once('data', () => socket.write(`${JSON.stringify({ type: 'Waiting' })}\n`));
    }));
    await new Promise<void>((resolve) => app!.listen(socketPath, resolve));
    process.env.CONDUIT_SOCKET_PATH = socketPath;
    const conduit = await ConduitClient.connect();

    const server = new Server({ name: 'conduit', version: '0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(CallToolRequestSchema, async (_request, extra) => {
      await runWithCallSignal(extra.signal, () => conduit.localShellCreate(null));
      return { content: [] };
    });
    const agent = new Client({ name: 'agent', version: '0' });
    const [agentSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), agent.connect(agentSide)]);

    const cancel = new AbortController();
    const calling = agent.callTool({ name: 'local_shell_create', arguments: {} }, undefined, { signal: cancel.signal });
    await new Promise((r) => setTimeout(r, 50));
    expect(closed).toBe(false);
    cancel.abort();
    await expect(calling).rejects.toThrow();
    await vi.waitFor(() => expect(closed).toBe(true));
    await agent.close();
  });
});
