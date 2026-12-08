// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConduitClient } from '../ipc-client.js';
import { buildToolRegistry } from '../tool-registry.js';
import { TOOL_CLASSES, toolCallClass, type ToolClass } from '../tool-classes.js';
import { linkedApp } from './linked-app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// Loaded by path: the MCP build may not compile files from electron/.
const mainProcess = (await import(path.join(here, '..', '..', '..', 'electron', 'ipc-server', 'request-classes.ts'))) as
  typeof import('../../../electron/ipc-server/request-classes.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-reach-'));
const socketPath = path.join(dir, 'conduit.sock');
let server: net.Server;
let received: Array<{ type: string; payload: Record<string, unknown> }> = [];

const TEXT = 'hello';
// One answer that every tool can read its result from.
const ANSWER: Record<string, unknown> = {
  success: true, session_id: 's1', id: 'e1', entry_id: 'e1', name: 'Web', title: 'Page', url: 'https://example.test/',
  content: TEXT, notes: TEXT, text: TEXT, output: TEXT, exit_code: 0, lines: [TEXT], total_lines: 1, alternate_screen: false,
  width: 800, height: 600, image: '', data: '', format: 'png', entries: [], connections: [], articles: [], tabs: [], elements: [],
  config: { content: TEXT }, entry_type: 'document', credential_type: null, password_ref: null, has_conflict: false,
  revealed: false, password: null, private_key: null, result: null, status: 'connected', connection_type: 'ssh',
};

beforeAll(async () => {
  server = net.createServer(linkedApp(socketPath).wrap((socket) => {
    socket.setEncoding('utf8');
    let data = '';
    socket.on('data', (chunk) => {
      data += chunk;
      if (!data.includes('\n')) return;
      const request = JSON.parse(data.slice(0, data.indexOf('\n')));
      received.push({ type: request.type, payload: request.payload ?? {} });
      const payload = request.type === 'ConnectionList' || request.type === 'CredentialList' ? [] : ANSWER;
      socket.end(JSON.stringify({ type: 'Success', payload }) + '\n');
    });
  }));
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  process.env.CONDUIT_SOCKET_PATH = socketPath;
});

afterAll(async () => {
  delete process.env.CONDUIT_SOCKET_PATH;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Arguments each tool accepts, beyond the generic fill below. */
const ARGS: Record<string, Record<string, unknown>> = {
  credential_read: { credential_id: 'c1' },
  secret_reveal: { secret: '0f8fad5b-d9cb-469f-a165-70867728950e', purpose: 'check' },
  kb_context: { entry_id: 'e1' },
  entry_edit_notes: { entry_id: 'e1', edits: [{ old_string: TEXT, new_string: 'bye' }] },
  website_navigate: { connection_id: 's1', url: 'https://example.test/' },
  website_create_tab: { connection_id: 's1', url: 'https://example.test/' },
  connection_open: { connection_type: 'ssh', host: 'h', port: 22 },
  ssh_key_generate: { name: 'k', type: 'ed25519' },
  terminal_send_keys: { connection_id: 's1', keys: 'x' },
  kb_import_notes: { entry_id: 'e1', articles: [{ title: 'A', content: TEXT }] },
};

function fill(schema: { properties?: Record<string, { type?: string; enum?: unknown[] }>; required?: string[] }): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const name of schema.required ?? []) {
    const prop = schema.properties?.[name] ?? {};
    if (prop.enum) args[name] = prop.enum[0];
    else if (prop.type === 'number' || prop.type === 'integer') args[name] = 1;
    else if (prop.type === 'boolean') args[name] = false;
    else if (prop.type === 'array') args[name] = [];
    else if (prop.type === 'object') args[name] = {};
    else args[name] = name.endsWith('_id') ? 's1' : TEXT;
  }
  return args;
}

const RANK: Record<ToolClass, number> = { look: 0, act: 1, 'always-ask': 2 };

function strictest(classes: ToolClass[]): ToolClass | null {
  return classes.reduce<ToolClass | null>((top, c) => (top === null || RANK[c] > RANK[top] ? c : top), null);
}

describe('tool classes reach the main process unchanged', () => {
  const registry = buildToolRegistry();

  for (const [tool, entry] of registry) {
    it(`${tool}: the requests it sends carry its class`, async () => {
      const client = await ConduitClient.connect();
      const args = { ...fill(entry.definition.inputSchema), ...ARGS[tool] };
      for (const targetIsOwn of [true, false]) {
        received = [];
        await entry.handler(client, args).catch(() => null);
        expect([tool, received.length > 0]).toEqual([tool, true]);
        const facts = { isOwnSession: () => targetIsOwn };
        const classes = received.map((r) => mainProcess.requestClass(r, facts));
        for (const r of received) expect([tool, r.type, mainProcess.requestTool(r.type) !== null]).toEqual([tool, r.type, true]);
        expect([tool, strictest(classes)]).toEqual([tool, toolCallClass(tool, args, { targetIsOwn })]);
      }
    });
  }

  it('covers every tool', () => {
    expect([...registry.keys()].sort()).toEqual(Object.keys(TOOL_CLASSES).sort());
  });

  it('carries a credential read that reveals the value as always-ask', async () => {
    const client = await ConduitClient.connect();
    received = [];
    await registry.get('credential_read')!.handler(client, { credential_id: 'c1', reveal: true, purpose: 'check' });
    expect(received.map((r) => mainProcess.requestClass(r, { isOwnSession: () => false }))).toEqual(['always-ask']);
  });
});
