// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ConduitClient } from '../../ipc-client.js';
import { buildToolRegistry } from '../../tool-registry.js';
import { linkedApp } from '../../__tests__/linked-app.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-vault-param-'));
const socketPath = path.join(dir, 'conduit.sock');
let server: net.Server;
let received: Array<{ type: string; payload: Record<string, unknown> }> = [];
let answers: Record<string, unknown> = {};

const WORK = { id: 'lin-work', name: 'Work' };
const CLINIC = { id: 'tv-clinic', name: 'Clinic' };
const SECRET = '0f8fad5b-d9cb-469f-a165-70867728950e';
const DEFAULT_ANSWER = { id: 'e1', name: 'web-01', notes: 'old', content: 'old', vault: WORK, success: true, output: 'ok', exit_code: 0 };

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

/** Each entry and credential tool, with arguments that reach the app. */
const TOOLS: Record<string, Record<string, unknown>> = {
  entry_info: { entry_id: 'e1' },
  entry_update_notes: { entry_id: 'e1', notes: 'new' },
  entry_edit_notes: { entry_id: 'e1', edits: [{ old_string: 'old', new_string: 'new' }] },
  entry_list: {},
  entry_search: { query: 'web' },
  ssh_key_generate: { name: 'k', type: 'ed25519' },
  credential_list: {},
  credential_read: { credential_id: 'c1' },
  credential_create: { name: 'login' },
  credential_delete: { credential_id: 'c1' },
  secret_create: { owner_id: 'e1', label: 'Root' },
  secret_rotate: { secret: SECRET },
  secret_commit: { secret: SECRET },
  secret_discard: { secret: SECRET },
  secret_capture: { connection_id: 's1', owner_id: 'e1', label: 'Key', pattern: 'x' },
  secret_reveal: { secret: SECRET, purpose: 'read it out' },
  command_execute: { entry_id: 'e1' },
  connection_open: { connection_type: 'ssh', host: 'h', port: 22, credential_id: 'c1' },
  document_read: { entry_id: 'd1' },
  document_create: { name: 'Runbook', content: 'x' },
  document_update: { entry_id: 'd1', content: 'x' },
  kb_context: { entry_id: 'e1' },
  kb_search: { query: 'dns' },
  kb_read: { article_id: 'a1' },
  kb_write: { scope: 'vault', kind: 'playbook', title: 't', content: 'c' },
  kb_log: { entry_id: 'e1', text: 'Rebooted' },
  kb_verify: { article_id: 'a1', still_true: true },
  kb_archive: { article_id: 'a1' },
  kb_import_notes: { entry_id: 'e1', articles: [{ title: 't', kind: 'facts', content: 'c' }] },
  kb_dismiss_migration: { entry_id: 'e1' },
};

const registry = buildToolRegistry();

async function run(tool: string, args: Record<string, unknown>): Promise<unknown> {
  received = [];
  const client = await ConduitClient.connect();
  return registry.get(tool)!.handler(client, args);
}

describe('entry, credential, document and knowledge base tools name their vault', () => {
  it.each(Object.keys(TOOLS))('%s offers a vault parameter that is never required', (tool) => {
    const schema = registry.get(tool)!.definition.inputSchema;
    expect(schema.properties.vault).toMatchObject({ type: 'string' });
    expect((schema.properties.vault as { description: string }).description).toMatch(/id or name/);
    expect(schema.required ?? []).not.toContain('vault');
  });

  it.each(Object.keys(TOOLS))('%s sends the vault it is given with every request', async (tool) => {
    await run(tool, { ...TOOLS[tool], vault: 'Work' });
    expect(received.length).toBeGreaterThan(0);
    for (const r of received) expect([tool, r.type, r.payload.vault]).toEqual([tool, r.type, 'Work']);
  });

  it.each(Object.keys(TOOLS))('%s sends no vault when it is left out', async (tool) => {
    await run(tool, TOOLS[tool]);
    for (const r of received) expect([tool, r.type, 'vault' in r.payload]).toEqual([tool, r.type, false]);
  });

  it('kb_write with edits reads and writes the article in the vault it is given', async () => {
    await run('kb_write', { article_id: 'a1', edits: [{ old_string: 'old', new_string: 'new' }], vault: 'Clinic' });
    expect(received.map((r) => [r.type, r.payload.vault])).toEqual([['KbRead', 'Clinic'], ['KbWrite', 'Clinic']]);
  });
});

describe('results say which vault', () => {
  it('lists and searches keep each item\'s vault and the vaults they skipped', async () => {
    const skipped = [{ id: 'lin-home', name: 'Home', reason: 'open_elsewhere' }];
    answers = {
      EntryList: { entries: [{ id: 'e1', name: 'web-01', vault: WORK }], skipped_vaults: skipped },
      EntrySearch: { entries: [{ id: 'e2', name: 'web-01', vault: CLINIC }], skipped_vaults: skipped },
      CredentialList: { credentials: [{ id: 'c1', name: 'Admin', vault: CLINIC }], skipped_vaults: skipped },
    };
    expect(await run('entry_list', {})).toEqual({ entries: [{ id: 'e1', name: 'web-01', vault: WORK }], skipped_vaults: skipped });
    expect(await run('entry_search', { query: 'web' })).toEqual({ entries: [{ id: 'e2', name: 'web-01', vault: CLINIC }], skipped_vaults: skipped });
    expect(await run('credential_list', {})).toMatchObject({ credentials: [{ id: 'c1', name: 'Admin', vault: CLINIC }], skipped_vaults: skipped });
    answers = {};
  });

  it('a knowledge search keeps each hit\'s vault and the vaults it skipped', async () => {
    const skipped = [{ id: 'lin-home', name: 'Home', reason: 'open_elsewhere' }];
    answers = { KbSearch: { results: [{ id: 'a1', title: 'DNS fix', vault: CLINIC }], skipped_vaults: skipped } };
    expect(await run('kb_search', { query: 'dns' })).toEqual({ results: [{ id: 'a1', title: 'DNS fix', vault: CLINIC }], skipped_vaults: skipped });
    answers = {};
  });

  it.each(['document_read', 'document_create', 'document_update', 'kb_read', 'kb_write', 'kb_log'])('%s says which vault it read or changed', async (tool) => {
    expect(await run(tool, { ...TOOLS[tool], vault: 'Work' })).toMatchObject({ vault: WORK });
  });

  it('a credential list from an app that answers with a bare array still works', async () => {
    answers = { CredentialList: [{ id: 'c1', name: 'Admin' }] };
    expect(await run('credential_list', {})).toEqual({ credentials: [expect.objectContaining({ id: 'c1', name: 'Admin' })], skipped_vaults: [] });
    answers = {};
  });

  it.each(['entry_info', 'credential_read', 'credential_create', 'credential_delete', 'secret_reveal'])('%s says which vault it read or changed', async (tool) => {
    answers = { CredentialGet: { ...DEFAULT_ANSWER, revealed: true, password: 'x' } };
    expect(await run(tool, { ...TOOLS[tool], vault: 'Work' })).toMatchObject({ vault: WORK });
    answers = {};
  });
});
