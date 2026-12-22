// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const socketPath = vi.hoisted(() => ({ current: '' }));
const state = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state.current } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => socketPath.current, isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true }), fullAutoAllowed: () => false }));

const { startIpcServer, stopIpcServer } = await import('../server.js');
const { HELLO_LINE_MAX, REQUEST_LINE_MAX } = await import('../line-limits.js');
const { oneOpenVault } = await import('./one-open-vault.js');
const { sendLinked } = await import('./linked-helper.js');
const { LINK_FILE_NAME, parseLink } = await import('../../services/agent-link/link-file.js');
const { helloLine, newChallenge, newLinkKey, helperProof } = await import('../../services/agent-link/link-proof.js');

let listed = 0;
let dir = '';
const linkFile = () => path.join(dir, LINK_FILE_NAME);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-link-server-'));
  socketPath.current = path.join(dir, 'conduit.sock');
  listed = 0;
  const vault = { isUnlocked: () => true, listEntries: () => { listed += 1; return []; }, getEntryMeta: () => ({ name: 'e', config: {} }) };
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
});

afterEach(() => {
  vi.restoreAllMocks();
  stopIpcServer();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Sends raw lines with no link proof, as a program without this user's link key would. */
function sendRaw(lines: string[]): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath.current);
    socket.setEncoding('utf8');
    let data = '';
    socket.on('data', (chunk: string) => { data += chunk; });
    socket.on('end', () => resolve(data.trim().split('\n').map((l) => JSON.parse(l))));
    socket.on('error', reject);
    socket.on('connect', () => socket.write(lines.join('')));
  });
}

describe('the agent link the app keeps for its helper', () => {
  it('is written next to the socket when the app starts listening, readable only by this user', async () => {
    await startIpcServer();
    const link = parseLink(fs.readFileSync(linkFile(), 'utf8'));
    expect(link?.address).toBe(socketPath.current);
    expect(link?.key).toMatch(/^[0-9a-f]{64}$/);
    expect(fs.statSync(linkFile()).mode & 0o777).toBe(0o600);
    expect(fs.statSync(socketPath.current).mode & 0o777).toBe(0o600);
  });

  it('has a new key on each start', async () => {
    await startIpcServer();
    const first = parseLink(fs.readFileSync(linkFile(), 'utf8'))?.key;
    stopIpcServer();
    await startIpcServer();
    expect(parseLink(fs.readFileSync(linkFile(), 'utf8'))?.key).not.toBe(first);
  });

  it('is removed when the app stops listening', async () => {
    await startIpcServer();
    stopIpcServer();
    expect(fs.existsSync(linkFile())).toBe(false);
  });

  it('lets a helper that proves the key make its request', async () => {
    await startIpcServer();
    const call = sendLinked(socketPath.current, { type: 'EntryList', payload: {} });
    await call.ended;
    expect(call.lines).toEqual([expect.objectContaining({ type: 'Success' })]);
    expect(listed).toBe(1);
  });

  it('runs nothing for a request sent without the hello first', async () => {
    await startIpcServer();
    const replies = await sendRaw([`${JSON.stringify({ type: 'EntryList', payload: {} })}\n`]);
    expect(replies).toEqual([{ type: 'Error', payload: { code: 'AGENT_LINK_REQUIRED', message: expect.any(String) } }]);
    expect(listed).toBe(0);
  });

  it('runs nothing for a request whose proof was made without the link key', async () => {
    await startIpcServer();
    const forged = helperProof(newLinkKey(), newChallenge());
    const replies = await sendRaw([helloLine(newChallenge()), `${JSON.stringify({ type: 'EntryList', payload: {}, link: forged })}\n`]);
    expect(replies[0]).toMatchObject({ type: 'LinkAnswer' });
    expect(replies[1]).toEqual({ type: 'Error', payload: { code: 'AGENT_LINK_REFUSED', message: expect.any(String) } });
    expect(listed).toBe(0);
  });

  it('refuses a first line longer than a hello can be, before any newline arrives', async () => {
    await startIpcServer();
    const replies = await sendRaw(['x'.repeat(HELLO_LINE_MAX + 1)]);
    expect(replies).toEqual([{ type: 'Error', payload: { code: 'REQUEST_TOO_LARGE', message: expect.any(String) } }]);
  });

  it('refuses a request line longer than the cap, and runs nothing', async () => {
    await startIpcServer();
    const replies = await sendRaw([helloLine(newChallenge()), 'y'.repeat(REQUEST_LINE_MAX + 1)]);
    expect(replies[0]).toMatchObject({ type: 'LinkAnswer' });
    expect(replies[1]).toEqual({ type: 'Error', payload: { code: 'REQUEST_TOO_LARGE', message: expect.any(String) } });
    expect(listed).toBe(0);
  });

  it('does not start, and writes no link, when the socket cannot be made private to this user', async () => {
    vi.spyOn(fs, 'chmodSync').mockImplementation(() => {
      throw new Error('EPERM: operation not permitted');
    });
    await expect(startIpcServer()).rejects.toThrow(/Could not make the agent socket private to this user: EPERM/);
    expect(fs.existsSync(linkFile())).toBe(false);
    expect(fs.existsSync(socketPath.current)).toBe(false);
  });

  it('creates the socket folder for this user only', async () => {
    socketPath.current = path.join(dir, 'fresh', 'conduit.sock');
    await startIpcServer();
    expect(fs.statSync(path.join(dir, 'fresh')).mode & 0o777).toBe(0o700);
  });
});
