// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ConduitClient } from '../ipc-client.js';
import { linkedApp } from './linked-app.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-reveal-'));
const socketPath = path.join(dir, 'conduit.sock');
let server: net.Server | null = null;

afterEach(async () => {
  vi.restoreAllMocks();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
  delete process.env.CONDUIT_SOCKET_PATH;
});

async function stubApp(): Promise<void> {
  server = net.createServer(linkedApp(socketPath).wrap((socket) => {
    socket.setEncoding('utf8');
    let data = '';
    socket.on('data', (chunk) => {
      data += chunk;
      if (data.includes('\n')) socket.end(JSON.stringify({ type: 'Success', payload: { revealed: true } }) + '\n');
    });
  }));
  await new Promise<void>((resolve) => server!.listen(socketPath, resolve));
  process.env.CONDUIT_SOCKET_PATH = socketPath;
}

// Every connection first waits at most this long for the app to prove itself.
const LINK_CHECK_MS = 10_000;

/** The idle limits the client set on its sockets once the app proved itself; 0 means none. */
function armedLimits() {
  const spy = vi.spyOn(net.Socket.prototype, 'setTimeout');
  return () => {
    const all = spy.mock.calls.map(([ms]) => ms);
    expect(all.filter((ms) => ms === LINK_CHECK_MS).length).toBe(all.length / 2);
    return all.filter((ms) => ms !== LINK_CHECK_MS);
  };
}

describe('ConduitClient reveal wait', () => {
  it('waits for the user\'s answer to a reveal with no time limit', async () => {
    await stubApp();
    const client = await ConduitClient.connect();
    const limits = armedLimits();
    await client.credentialGet('c1', { purpose: 'read it out' });
    expect(limits().every((ms) => ms === 0)).toBe(true);
  });

  it.each([
    ['rdp_type', (c: ConduitClient) => c.rdpType('s', 'x {{secret:11111111-2222-4333-8444-555555555555}}', 10)],
    ['vnc_type', (c: ConduitClient) => c.vncType('s', '{{cred:11111111-2222-4333-8444-555555555555.username}}')],
    ['terminal_execute', (c: ConduitClient) => c.terminalExecute('s', 'echo {{cred:11111111-2222-4333-8444-555555555555}}', 1000, 'auto')],
    ['terminal_send_keys', (c: ConduitClient) => c.terminalSendKeys('s', Buffer.from('{{secret:11111111-2222-4333-8444-555555555555}}\r'), 100)],
    ['connection_open with a stored credential', (c: ConduitClient) => c.connectionOpen('ssh', 'h', 22, 'cred-1')],
    ['connection_open with a ref', (c: ConduitClient) => c.connectionOpen('ssh', 'h', 22, null, 'u', '{{secret:11111111-2222-4333-8444-555555555555}}')],
  ])('waits with no time limit when %s may ask the user before typing a secret', async (_label, call) => {
    await stubApp();
    const client = await ConduitClient.connect();
    const limits = armedLimits();
    await call(client);
    expect(limits().every((ms) => ms === 0)).toBe(true);
  });

  it('keeps the usual limit when typing plain text', async () => {
    await stubApp();
    const client = await ConduitClient.connect();
    const limits = armedLimits();
    await client.rdpType('s', 'hello {{not a ref}}', 0);
    expect(limits()).toEqual([30_000]);
  });

  it('gives a connection longer than any normal login takes, as the app closes one nobody waits for any more', async () => {
    await stubApp();
    const client = await ConduitClient.connect();
    const limits = armedLimits();
    await client.connectionOpen('ssh', 'h', 22, null, 'u', 'typed');
    await client.connectionOpenEntry('e1');
    expect(limits()).toEqual([120_000, 120_000]);
  });

  it('keeps the usual limit on a read without reveal', async () => {
    await stubApp();
    const client = await ConduitClient.connect();
    const limits = armedLimits();
    await client.credentialGet('c1');
    expect(limits()).toContain(30_000);
  });
});
