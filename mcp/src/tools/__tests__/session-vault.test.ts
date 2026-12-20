// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ConduitClient } from '../../ipc-client.js';
import { buildToolRegistry } from '../../tool-registry.js';
import { linkedApp } from '../../__tests__/linked-app.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-session-vault-'));
const socketPath = path.join(dir, 'conduit.sock');
let server: net.Server;
let received: Array<{ type: string; payload: Record<string, unknown> }> = [];
let answers: Record<string, unknown> = {};

const WORK = { id: 'lin-work', name: 'Work' };
const CLINIC = { id: 'tv-clinic', name: 'Clinic' };
const DEFAULT_ANSWER = { success: true, exit_code: 0, output: 'ok', screen: '', filled: true, session_id: 's1', status: 'connected' };

beforeAll(async () => {
  server = net.createServer(linkedApp(socketPath).wrap((socket) => {
    socket.setEncoding('utf8');
    let data = '';
    socket.on('data', (chunk) => {
      data += chunk;
      if (!data.includes('\n')) return;
      const request = JSON.parse(data.slice(0, data.indexOf('\n')));
      received.push({ type: request.type, payload: request.payload ?? {} });
      socket.end(JSON.stringify({ type: 'Success', payload: answers[request.type] ?? DEFAULT_ANSWER }) + '\n');
    });
  }));
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  process.env.CONDUIT_SOCKET_PATH = socketPath;
});

afterAll(async () => {
  delete process.env.CONDUIT_SOCKET_PATH;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(dir, { recursive: true, force: true });
});

const registry = buildToolRegistry();

async function run(tool: string, args: Record<string, unknown>): Promise<unknown> {
  received = [];
  const client = await ConduitClient.connect();
  return registry.get(tool)!.handler(client, args);
}

/** Each tool that types text, with arguments that reach the app. */
const TYPING: Record<string, Record<string, unknown>> = {
  terminal_execute: { connection_id: 's1', command: 'uptime' },
  terminal_send_keys: { connection_id: 's1', keys: 'y\\r', wait_ms: 100 },
  rdp_type: { connection_id: 's1', text: 'hello' },
  vnc_type: { connection_id: 's1', text: 'hello' },
  website_type: { connection_id: 's1', text: 'hello' },
  website_fill_input: { connection_id: 's1', selector: '#pw', value: 'hello' },
};

describe('typing tools name the vault their secret refs come from', () => {
  it.each(Object.keys(TYPING))('%s offers a vault parameter that is never required and says the session\'s own vault is the default', (tool) => {
    const schema = registry.get(tool)!.definition.inputSchema;
    const vault = schema.properties.vault as { type: string; description: string };
    expect(vault.type).toBe('string');
    expect(vault.description).toMatch(/refs/);
    expect(vault.description).toMatch(/session was opened from/);
    expect(vault.description).toMatch(/asks the user/);
    expect(schema.required ?? []).not.toContain('vault');
  });

  it.each(Object.keys(TYPING))('%s sends the vault it is given', async (tool) => {
    await run(tool, { ...TYPING[tool], vault: 'Clinic' });
    expect(received.length).toBeGreaterThan(0);
    for (const r of received) expect([tool, r.type, r.payload.vault]).toEqual([tool, r.type, 'Clinic']);
  });

  it.each(Object.keys(TYPING))('%s sends no vault when it is left out', async (tool) => {
    await run(tool, TYPING[tool]);
    for (const r of received) expect([tool, r.type, 'vault' in r.payload]).toEqual([tool, r.type, false]);
  });
});

describe('opening an asset\'s session names its vault', () => {
  it('connection_open_entry offers a vault parameter, sends it, and says which vault the session came from', async () => {
    const schema = registry.get('connection_open_entry')!.definition.inputSchema;
    expect((schema.properties.vault as { description: string }).description).toMatch(/id or name/);
    expect(schema.required).toEqual(['entry_id']);
    answers = { ConnectionOpenEntry: { session_id: 's9', entry_id: 'e1', connection_type: 'ssh', status: 'connected', vault: CLINIC } };
    expect(await run('connection_open_entry', { entry_id: 'e1', vault: 'Clinic' })).toMatchObject({ id: 's9', entry_id: 'e1', vault: CLINIC });
    expect(received).toEqual([{ type: 'ConnectionOpenEntry', payload: { entry_id: 'e1', ssh_auth_method: null, vault: 'Clinic' } }]);
    answers = {};
  });

  it('connection_open_entry sends no vault when it is left out, and reports none when the app sends none', async () => {
    answers = { ConnectionOpenEntry: { session_id: 's9', connection_type: 'ssh', status: 'connected' } };
    expect(await run('connection_open_entry', { entry_id: 'e1' })).not.toHaveProperty('vault');
    expect('vault' in received[0].payload).toBe(false);
    answers = {};
  });
});

describe('the open-session list says which vault each item is in', () => {
  it('keeps each item\'s vault, gives a session with no entry no entry, and passes on the skipped vaults', async () => {
    const skipped = [{ id: 'lin-home', name: 'Home', reason: 'open_elsewhere' }];
    answers = {
      ConnectionList: {
        connections: [
          { id: 's1', entry_id: 'e1', name: 'web-01', connection_type: 'ssh', status: 'connected', vault: CLINIC },
          { id: 'shell', entry_id: null, name: 'Local Shell', connection_type: 'local_shell', status: 'connected' },
          { id: 'e1', entry_id: 'e1', name: 'web-01', connection_type: 'ssh', status: 'disconnected', vault: WORK },
        ],
        skipped_vaults: skipped,
      },
    };
    const listed = (await run('connection_list', {})) as { connections: Record<string, unknown>[]; skipped_vaults: unknown };
    expect(listed.connections.map((c) => [c.id, c.entry_id, c.vault ?? null])).toEqual([
      ['s1', 'e1', CLINIC],
      ['shell', null, null],
      ['e1', 'e1', WORK],
    ]);
    expect(listed.connections[1]).not.toHaveProperty('vault');
    expect(listed.skipped_vaults).toEqual(skipped);
    answers = {};
  });

  it('offers a vault parameter to list one vault, and sends it only when given', async () => {
    const schema = registry.get('connection_list')!.definition.inputSchema;
    expect((schema.properties.vault as { description: string }).description).toMatch(/Leave it out to cover every open vault/);
    await run('connection_list', { vault: 'Work' });
    expect(received).toEqual([{ type: 'ConnectionList', payload: { vault: 'Work' } }]);
    await run('connection_list', {});
    expect(received).toEqual([{ type: 'ConnectionList', payload: {} }]);
  });

  it('still reads a list from an app that answers with a bare array', async () => {
    answers = { ConnectionList: [{ id: 's1', entry_id: null, name: 'Local Shell', connection_type: 'local_shell', status: 'connected' }] };
    expect(await run('connection_list', {})).toMatchObject({ connections: [{ id: 's1', entry_id: null }], skipped_vaults: [] });
    answers = {};
  });
});
