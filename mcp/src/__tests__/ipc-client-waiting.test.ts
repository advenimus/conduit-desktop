// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ConduitClient, IpcRequestError } from '../ipc-client.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-waiting-'));
const socketPath = path.join(dir, 'conduit.sock');
let server: net.Server | null = null;
let ended = false;

afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
  delete process.env.CONDUIT_SOCKET_PATH;
});

/** An app that says the call waits for the user, then answers with `final` once `release` is called. */
async function waitingApp(final: Record<string, unknown>): Promise<() => void> {
  let release: () => void = () => {};
  ended = false;
  server = net.createServer((socket) => {
    socket.setEncoding('utf8');
    socket.on('end', () => { ended = true; });
    socket.once('data', () => {
      socket.write(`${JSON.stringify({ type: 'Waiting' })}\n`);
      release = () => socket.end(`${JSON.stringify(final)}\n`);
    });
  });
  await new Promise<void>((resolve) => server!.listen(socketPath, resolve));
  process.env.CONDUIT_SOCKET_PATH = socketPath;
  return () => release();
}

describe('a call the app says waits for the user', () => {
  it('keeps the connection open, stops timing it, and returns the answer that follows', async () => {
    const release = await waitingApp({ type: 'Success', payload: [] });
    const client = await ConduitClient.connect();
    const limits = vi.spyOn(net.Socket.prototype, 'setTimeout');
    const listing = client.connectionList();
    await vi.waitFor(() => expect(limits.mock.calls.map(([ms]) => ms)).toEqual([30_000, 0]));
    expect(ended).toBe(false);
    release();
    expect(await listing).toEqual([]);
  });

  it('passes a denial on to the tool as the app\'s error', async () => {
    const release = await waitingApp({ type: 'Error', payload: { code: 'APPROVAL_DENIED', message: 'The user did not allow this action (local_shell_create).' } });
    const client = await ConduitClient.connect();
    const opening = client.localShellCreate(null);
    await new Promise((r) => setTimeout(r, 20));
    release();
    await expect(opening).rejects.toBeInstanceOf(IpcRequestError);
    await expect(opening).rejects.toMatchObject({ code: 'APPROVAL_DENIED' });
  });

  it('reads an answer that arrives in the same chunk as the waiting line', async () => {
    server = net.createServer((socket) => {
      socket.once('data', () => socket.end(`${JSON.stringify({ type: 'Waiting' })}\n${JSON.stringify({ type: 'Success', payload: [] })}\n`));
    });
    await new Promise<void>((resolve) => server!.listen(socketPath, resolve));
    process.env.CONDUIT_SOCKET_PATH = socketPath;
    const client = await ConduitClient.connect();
    expect(await client.connectionList()).toEqual([]);
  });
});
