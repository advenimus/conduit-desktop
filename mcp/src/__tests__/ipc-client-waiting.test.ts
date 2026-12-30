// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ConduitClient, IpcRequestError, runWithCallSignal } from '../ipc-client.js';
import { linkedApp } from './linked-app.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-waiting-'));
const socketPath = path.join(dir, 'conduit.sock');
let server: net.Server | null = null;
let ended = false;
let waiting = false;
// Every connection first waits at most this long for the app to prove itself.
const LINK_CHECK_MS = 10_000;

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
  waiting = false;
  server = net.createServer(linkedApp(socketPath).wrap((socket) => {
    socket.setEncoding('utf8');
    socket.on('end', () => { ended = true; });
    socket.once('data', () => {
      socket.write(`${JSON.stringify({ type: 'Waiting' })}\n`);
      waiting = true;
      release = () => socket.end(`${JSON.stringify(final)}\n`);
    });
  }));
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
    await vi.waitFor(() => expect(limits.mock.calls.map(([ms]) => ms)).toEqual([LINK_CHECK_MS, 30_000, 0]));
    expect(ended).toBe(false);
    release();
    expect(await listing).toEqual({ connections: [], skipped_vaults: [] });
  });

  it('gives a text that is typed slowly the time that takes, as the app stops typing when the call gives up', async () => {
    const release = await waitingApp({ type: 'Success', payload: { success: true } });
    const client = await ConduitClient.connect();
    const limits = vi.spyOn(net.Socket.prototype, 'setTimeout');
    const typing = client.rdpType('rdp-1', 'x'.repeat(1_000), 50);
    await vi.waitFor(() => expect(limits.mock.calls.map(([ms]) => ms)).toEqual([LINK_CHECK_MS, 80_000, 0]));
    release();
    await typing;
  });

  it('passes a denial on to the tool as the app\'s error', async () => {
    const release = await waitingApp({ type: 'Error', payload: { code: 'APPROVAL_DENIED', message: 'The user did not allow this action (local_shell_create).' } });
    const client = await ConduitClient.connect();
    const opening = client.localShellCreate(null);
    await vi.waitFor(() => expect(waiting).toBe(true));
    release();
    await expect(opening).rejects.toBeInstanceOf(IpcRequestError);
    await expect(opening).rejects.toMatchObject({ code: 'APPROVAL_DENIED' });
  });

  it('closes the call\'s connection when the agent cancels the tool call, so the app takes its question down', async () => {
    const release = await waitingApp({ type: 'Success', payload: [] });
    let closed = false;
    server!.on('connection', (socket) => socket.on('close', () => { closed = true; }));
    const client = await ConduitClient.connect();
    const cancel = new AbortController();
    const listing = runWithCallSignal(cancel.signal, () => client.connectionList());
    await vi.waitFor(() => expect(waiting).toBe(true));
    cancel.abort();
    await expect(listing).rejects.toThrow(/cancelled/);
    await vi.waitFor(() => expect(closed).toBe(true));
    release();
  });

  it('sends nothing for a tool call cancelled before its request', async () => {
    let connections = 0;
    linkedApp(socketPath);
    server = net.createServer(() => { connections += 1; });
    await new Promise<void>((resolve) => server!.listen(socketPath, resolve));
    process.env.CONDUIT_SOCKET_PATH = socketPath;
    const client = await ConduitClient.connect();
    await expect(runWithCallSignal(AbortSignal.abort(), () => client.connectionList())).rejects.toThrow(/cancelled/);
    expect(connections).toBe(0);
  });

  it('reads an answer that arrives in the same chunk as the waiting line', async () => {
    server = net.createServer(linkedApp(socketPath).wrap((socket) => {
      socket.once('data', () => socket.end(`${JSON.stringify({ type: 'Waiting' })}\n${JSON.stringify({ type: 'Success', payload: [] })}\n`));
    }));
    await new Promise<void>((resolve) => server!.listen(socketPath, resolve));
    process.env.CONDUIT_SOCKET_PATH = socketPath;
    const client = await ConduitClient.connect();
    expect(await client.connectionList()).toEqual({ connections: [], skipped_vaults: [] });
  });
});
