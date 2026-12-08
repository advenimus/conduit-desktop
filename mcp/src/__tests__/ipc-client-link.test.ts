// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ConduitClient } from '../ipc-client.js';
import { answerLine, appProof, newLinkKey, parseHello } from '../agent-link/link-proof.js';
import { formatLink, LINK_FILE_NAME } from '../agent-link/link-file.js';
import { linkedApp } from './linked-app.js';

const TOKEN = 'agent-token-from-conduit';
const PASSWORD = 'hunter2-password-value';
const NOT_THIS_USERS_APP = /only talks to this user's Conduit app/;

let dir = '';
let socketPath = '';
let server: net.Server | null = null;

afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.CONDUIT_SOCKET_PATH;
  delete process.env.CONDUIT_AGENT_TOKEN;
});

async function listen(handler: (socket: net.Socket) => void): Promise<void> {
  server = net.createServer(handler);
  await new Promise<void>((resolve) => server!.listen(socketPath, resolve));
}

function freshSocket(): void {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-link-client-'));
  socketPath = path.join(dir, 'conduit.sock');
  process.env.CONDUIT_SOCKET_PATH = socketPath;
  process.env.CONDUIT_AGENT_TOKEN = TOKEN;
}

/** A program on the Conduit address that records every byte and answers with whatever `reply` makes of the hello. */
async function otherProgram(reply: (hello: string) => string): Promise<string[]> {
  const received: string[] = [];
  await listen((socket) => {
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      received.push(chunk);
      if (received.length === 1) socket.write(reply(chunk.trim()));
    });
  });
  return received;
}

function sendPassword(client: ConduitClient): Promise<unknown> {
  return client.connectionOpen('ssh', 'host.example', 22, null, 'root', PASSWORD);
}

function expectNothingSensitive(received: string[]): void {
  const all = received.join('');
  expect(all).not.toContain(TOKEN);
  expect(all).not.toContain(PASSWORD);
  expect(all).not.toContain('ConnectionOpen');
  expect(received).toHaveLength(1);
  expect(parseHello(received[0].trim())).not.toBeNull();
}

describe('the agent helper only talks to this user\'s Conduit app', () => {
  it('sends the request, token and password once the app proves it holds the link key', async () => {
    freshSocket();
    const app = linkedApp(socketPath);
    const received: Array<Record<string, unknown>> = [];
    await listen(app.wrap((socket) => {
      socket.once('data', (line: string) => {
        received.push(JSON.parse(line.slice(0, line.indexOf('\n'))));
        socket.end(`${JSON.stringify({ type: 'Success', payload: { id: 's1' } })}\n`);
      });
    }));
    const client = await ConduitClient.connect();
    await expect(sendPassword(client)).resolves.toEqual({ id: 's1' });
    expect(app.refused).toEqual([]);
    expect(received[0]).toMatchObject({ type: 'ConnectionOpen', token: TOKEN, payload: { password: PASSWORD } });
  });

  it('sends nothing but its hello to a program that does not know the key', async () => {
    freshSocket();
    linkedApp(socketPath);
    const received = await otherProgram((hello) => answerLine(newLinkKey(), parseHello(hello)!, '00'.repeat(32)));
    const client = await ConduitClient.connect();
    await expect(sendPassword(client)).rejects.toThrow(NOT_THIS_USERS_APP);
    expectNothingSensitive(received);
  });

  it('refuses an answer that proves a different challenge', async () => {
    freshSocket();
    const { key } = linkedApp(socketPath);
    const received = await otherProgram(() => answerLine(key, 'ee'.repeat(32), '00'.repeat(32)));
    const client = await ConduitClient.connect();
    await expect(sendPassword(client)).rejects.toThrow(NOT_THIS_USERS_APP);
    expectNothingSensitive(received);
  });

  it('refuses a program that replies without any proof', async () => {
    freshSocket();
    linkedApp(socketPath);
    const received = await otherProgram(() => `${JSON.stringify({ type: 'Success', payload: { id: 'x' } })}\n`);
    const client = await ConduitClient.connect();
    await expect(sendPassword(client)).rejects.toThrow(NOT_THIS_USERS_APP);
    expectNothingSensitive(received);
  });

  it('refuses a program that sends the waiting line instead of a proof', async () => {
    freshSocket();
    linkedApp(socketPath);
    const received = await otherProgram(() => `${JSON.stringify({ type: 'Waiting' })}\n`);
    const client = await ConduitClient.connect();
    await expect(sendPassword(client)).rejects.toThrow(NOT_THIS_USERS_APP);
    expectNothingSensitive(received);
  });

  it('sends a proof of its own only for the challenge the app gave', async () => {
    freshSocket();
    const { key } = linkedApp(socketPath);
    const received: string[] = [];
    await listen((socket) => {
      socket.setEncoding('utf8');
      socket.on('data', (chunk: string) => {
        received.push(chunk);
        if (received.length === 1) socket.write(answerLine(key, parseHello(chunk.trim())!, 'cd'.repeat(32)));
        else socket.end(`${JSON.stringify({ type: 'Success', payload: {} })}\n`);
      });
    });
    const client = await ConduitClient.connect();
    await client.connectionList();
    const request = JSON.parse(received[1]) as { link: string };
    expect(request.link).not.toBe(appProof(key, 'cd'.repeat(32)));
    expect(request.link).toMatch(/^[0-9a-f]{64}$/);
  });

  it('reads the link again for each request, so it follows the app across a restart', async () => {
    freshSocket();
    const served: string[] = [];
    const answer = (name: string) => (socket: net.Socket) =>
      socket.once('data', () => {
        served.push(name);
        socket.end(`${JSON.stringify({ type: 'Success', payload: {} })}\n`);
      });
    const first = linkedApp(socketPath);
    await listen(first.wrap(answer('first start')));
    const client = await ConduitClient.connect();
    await client.connectionList();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    const second = linkedApp(socketPath);
    await listen(second.wrap(answer('second start')));
    await client.connectionList();
    expect(served).toEqual(['first start', 'second start']);
    expect([first.refused, second.refused]).toEqual([[], []]);
  });

  it('gives up on a program that never answers the link check, even for a call with no time limit', async () => {
    freshSocket();
    linkedApp(socketPath);
    const sockets: net.Socket[] = [];
    const limits = vi.spyOn(net.Socket.prototype, 'setTimeout').mockImplementation(function (this: net.Socket) {
      sockets.push(this);
      return this;
    });
    const received = await otherProgram(() => '');
    const client = await ConduitClient.connect();
    const reveal = client.credentialGet('c1', { reveal: true, purpose: 'read it out' });
    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(limits.mock.calls.map(([ms]) => ms)).toEqual([10_000]);
    sockets[0].emit('timeout');
    await expect(reveal).rejects.toThrow('The Conduit app did not answer the agent link check');
    expectNothingSensitive(received);
  });

  it('says the app is not running when there is no link file', async () => {
    freshSocket();
    await expect(ConduitClient.connect()).rejects.toThrow('Conduit app is not running');
  });

  it('refuses to start from a link file other accounts can read', async () => {
    freshSocket();
    const file = path.join(dir, LINK_FILE_NAME);
    fs.writeFileSync(file, formatLink({ address: socketPath, key: newLinkKey() }));
    fs.chmodSync(file, 0o644);
    await expect(ConduitClient.connect()).rejects.toThrow(/private to this user/);
  });

  it('stops a request when the link file is removed while running', async () => {
    freshSocket();
    const app = linkedApp(socketPath);
    await listen(app.wrap((socket) => socket.once('data', () => socket.end(`${JSON.stringify({ type: 'Success', payload: {} })}\n`))));
    const client = await ConduitClient.connect();
    fs.rmSync(path.join(dir, LINK_FILE_NAME));
    await expect(client.connectionList()).rejects.toThrow('Conduit app is not running');
  });
});
