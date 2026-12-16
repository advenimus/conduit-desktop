/**
 * A stand-in app for running every tool's handler end to end: it records each request a tool sends
 * on the socket and answers with one reply every tool can read its result from.
 */

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { linkedApp } from './linked-app.js';

export interface SentRequest {
  readonly type: string;
  readonly payload: Record<string, unknown>;
}

const TEXT = 'hello';

const ANSWER: Record<string, unknown> = {
  success: true, session_id: 's1', id: 'e1', entry_id: 'e1', name: 'Web', title: 'Page', url: 'https://example.test/',
  content: TEXT, notes: TEXT, text: TEXT, output: TEXT, exit_code: 0, lines: [TEXT], total_lines: 1, alternate_screen: false,
  width: 800, height: 600, image: '', data: '', format: 'png', entries: [], connections: [], articles: [], tabs: [], elements: [],
  config: { content: TEXT }, entry_type: 'document', credential_type: null, password_ref: null, has_conflict: false,
  revealed: false, password: null, private_key: null, result: null, status: 'connected', connection_type: 'ssh',
};

/** Arguments each tool needs beyond the generic fill below. */
export const TOOL_ARGS: Record<string, Record<string, unknown>> = {
  credential_read: { credential_id: 'c1' },
  secret_reveal: { secret: randomUUID(), purpose: 'check' },
  kb_context: { entry_id: 'e1' },
  entry_edit_notes: { entry_id: 'e1', edits: [{ old_string: TEXT, new_string: 'bye' }] },
  website_navigate: { connection_id: 's1', url: 'https://example.test/' },
  website_create_tab: { connection_id: 's1', url: 'https://example.test/' },
  connection_open: { connection_type: 'ssh', host: 'h', port: 22 },
  ssh_key_generate: { name: 'k', type: 'ed25519' },
  terminal_send_keys: { connection_id: 's1', keys: 'x' },
  kb_import_notes: { entry_id: 'e1', articles: [{ title: 'A', kind: 'facts', content: TEXT }] },
};

type PropertySchema = { type?: string | readonly string[]; enum?: readonly unknown[] };

/** A value for every required argument of `schema`. */
export function fillRequired(schema: { properties?: Record<string, PropertySchema>; required?: readonly string[] }): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const name of schema.required ?? []) {
    const prop = schema.properties?.[name] ?? {};
    const type = Array.isArray(prop.type) ? prop.type[0] : prop.type;
    if (prop.enum) args[name] = prop.enum[0];
    else if (type === 'number' || type === 'integer') args[name] = 1;
    else if (type === 'boolean') args[name] = false;
    else if (type === 'array') args[name] = [];
    else if (type === 'object') args[name] = {};
    else args[name] = name.endsWith('_id') ? 's1' : TEXT;
  }
  return args;
}

export interface StandInApp {
  /** Requests received since the last `take()`, which empties the list. */
  take(): SentRequest[];
  close(): Promise<void>;
}

/** Starts the stand-in app and points the helper's socket path at it. */
export async function startStandInApp(): Promise<StandInApp> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-tools-'));
  const socketPath = path.join(dir, 'conduit.sock');
  let received: SentRequest[] = [];
  const server = net.createServer(linkedApp(socketPath).wrap((socket) => {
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
  return {
    take() {
      const taken = received;
      received = [];
      return taken;
    },
    async close() {
      delete process.env.CONDUIT_SOCKET_PATH;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}
