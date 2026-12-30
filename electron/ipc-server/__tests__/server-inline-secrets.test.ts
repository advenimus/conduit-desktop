// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }), fullAutoAllowed: () => true }));

const { handleRequest } = await import('../server.js');
const { oneOpenVault } = await import('./one-open-vault.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');

const VALUE_A = 'placeholder-value-a';
const VALUE_B = 'placeholder value b';

interface FakeEntry {
  id: string;
  name: string;
  entry_type: string;
  notes: string | null;
  config: Record<string, unknown>;
  tags: string[];
  folder_id: string | null;
  parent_entry_id: string | null;
  credential_id: string | null;
  host: string | null;
  created_at: string;
  updated_at: string;
}

function entry(over: Partial<FakeEntry> & { id: string }): FakeEntry {
  return {
    name: over.id, entry_type: 'ssh', notes: null, config: {}, tags: [], folder_id: null, parent_entry_id: null,
    credential_id: null, host: null, created_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-10-01T00:00:00.000Z', ...over,
  };
}

function fakeState(entries: FakeEntry[]) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const passwords = new Map<string, string>();
  let unlocked = true;
  const getEntryMeta = (id: string) => {
    if (!unlocked) throw new Error('Vault is locked');
    const e = byId.get(id);
    if (!e) throw new Error(`Entry not found: ${id}`);
    return e;
  };
  const vault = {
    isUnlocked: () => unlocked,
    lock: () => { unlocked = false; },
    getEntryMeta,
    getEntry: getEntryMeta,
    contentStamp: () => null,
    listEntries: () => [...byId.values()],
    listFolders: () => [],
    runNonInteractive: <T>(fn: () => T) => fn(),
    createEntry: (input: Partial<FakeEntry> & { password?: string }) => {
      const { password, ...rest } = input;
      const created = entry({ ...rest, id: rest.id ?? `new-${byId.size}` });
      byId.set(created.id, created);
      if (password !== undefined) passwords.set(created.id, password);
      return created;
    },
    updateEntry: (id: string, changes: Partial<FakeEntry>) => {
      const next = { ...getEntryMeta(id), ...changes };
      byId.set(id, next);
      return next;
    },
    deleteEntry: (id: string) => byId.delete(id),
    recordPasswordHistory: () => undefined,
    /** Values stored as embedded secrets: where a restored !!value!! ends up after the save converts it. */
    storedValues: () => [...passwords.values()],
  };
  return {
    vault,
    mcpConnections: new Map(),
    openVaults: oneOpenVault(vault),
    terminalManager: { listSessions: () => [], isAgentTerminal: () => false, isConnected: () => false },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [] },
  };
}

type State = Parameters<typeof handleRequest>[1];

const AGENT = { id: 'agent-a', pid: 101, client: 'some-program' };

beforeEach(() => resetSessionClaimsForTest());

const call = (state: ReturnType<typeof fakeState>, type: string, payload: Record<string, unknown>) =>
  handleRequest({ type, payload, agent: AGENT }, state as unknown as State);

function article(id: string, content: string, owner = 'e1'): FakeEntry {
  const kb = { v: 1, scope: 'asset', kind: 'facts', summary: 'Facts', pinned: false, status: 'active', author: { kind: 'user' } };
  return entry({ id, name: `Article ${id}`, entry_type: 'document', parent_entry_id: owner, config: { content, kb } });
}

describe('notes leave the vault masked', () => {
  it('EntryGetInfo shows each inline !!value!! in notes as a numbered token', async () => {
    const state = fakeState([entry({ id: 'e1', notes: `Admin: !!${VALUE_A}!!\nDB: !!${VALUE_B}!!` })]);
    const res = await handleRequest({ type: 'EntryGetInfo', payload: { id: 'e1', include_notes: true }, agent: AGENT }, state as unknown as State);
    expect(res.type).toBe('Success');
    expect((res.payload as { notes: string }).notes).toBe('Admin: [SECRET_1]\nDB: [SECRET_2]');
    expect(JSON.stringify(res)).not.toContain(VALUE_A);
  });

  it('EntryGetDocument shows inline values in a document body as tokens', async () => {
    const state = fakeState([entry({ id: 'd1', entry_type: 'document', config: { content: `Key: !!${VALUE_A}!!` } })]);
    const res = await call(state, 'EntryGetDocument', { id: 'd1' });
    expect((res.payload as { content: string }).content).toBe('Key: [SECRET_1]');
  });

  it('KbRead shows inline values in an article body as tokens', async () => {
    const state = fakeState([article('a1', `Root: !!${VALUE_A}!!`)]);
    const res = await call(state, 'KbRead', { article_id: 'a1' });
    expect((res.payload as { content: string }).content).toBe('Root: [SECRET_1]');
  });

  it('KbSearch neither matches nor quotes an inline value', async () => {
    const state = fakeState([article('a1', `${'filler '.repeat(20)}pw !!${VALUE_A} and more!! end`)]);
    const byValue = await call(state, 'KbSearch', { query: VALUE_A });
    expect((byValue.payload as { results: unknown[] }).results).toEqual([]);

    const byWord = await call(state, 'KbSearch', { query: 'pw' });
    const [hit] = (byWord.payload as { results: Array<{ snippet: string }> }).results;
    expect(hit.snippet).toContain('pw [SECRET_1] end');
    expect(JSON.stringify(byWord)).not.toMatch(/placeholder|and more/);
  });

  it('EntryUpdateNotes puts a kept token back as its stored value', async () => {
    const state = fakeState([entry({ id: 'e1', notes: `Admin: !!${VALUE_A}!!\nDB: !!${VALUE_B}!!` })]);
    const res = await call(state, 'EntryUpdateNotes', { id: 'e1', notes: 'Admin (root): [SECRET_1]' });
    expect(res).toMatchObject({ type: 'Success', payload: { secrets_encrypted: 1, secrets_removed: 1 } });
    expect(state.vault.storedValues()).toEqual([VALUE_A]);
    expect(state.vault.getEntryMeta('e1').notes).toMatch(/^Admin \(root\): \{\{secret:[^}]+\}\}$/);
  });

  it('EntryUpdateNotes through an open session restores against the entry it was opened from', async () => {
    const state = fakeState([entry({ id: 'e1', notes: `Admin: !!${VALUE_A}!!` })]);
    state.mcpConnections.set('sess-1', { origin: { entryId: 'e1' } });
    const res = await call(state, 'EntryUpdateNotes', { id: 'sess-1', notes: '[SECRET_1]' });
    expect(res).toMatchObject({ type: 'Success', payload: { secrets_removed: 0 } });
    expect(state.vault.storedValues()).toEqual([VALUE_A]);
  });

  it('refuses a token the stored text does not have, and saves nothing', async () => {
    const state = fakeState([entry({ id: 'e1', notes: `Admin: !!${VALUE_A}!!` })]);
    const res = await call(state, 'EntryUpdateNotes', { id: 'e1', notes: '[SECRET_2]' });
    expect(res).toEqual({
      type: 'Error',
      payload: { code: 'INVALID_ARGUMENT', message: expect.stringMatching(/SECRET_2.*Nothing was saved\.$/) },
    });
    expect(state.vault.getEntryMeta('e1').notes).toBe(`Admin: !!${VALUE_A}!!`);
  });

  it('lets a write to an entry that does not exist be refused as not found, before any token is restored', async () => {
    const state = fakeState([]);
    const res = await call(state, 'EntryUpdateNotes', { id: 'gone', notes: '[SECRET_1]' });
    expect(res.payload).toMatchObject({ code: 'NOT_FOUND', message: expect.stringContaining('gone') });
  });

  it('DocumentUpdate puts a kept token back into the document body', async () => {
    const state = fakeState([entry({ id: 'd1', entry_type: 'document', config: { content: `Key: !!${VALUE_A}!!` } })]);
    const res = await call(state, 'DocumentUpdate', { id: 'd1', content: 'New key line: [SECRET_1]', name: null });
    expect(res).toMatchObject({ type: 'Success', payload: { secrets_encrypted: 1, secrets_removed: 0 } });
    expect(state.vault.storedValues()).toEqual([VALUE_A]);
  });

  it('KbWrite puts a kept token back into the article body', async () => {
    const state = fakeState([entry({ id: 'e1' }), article('a1', `Root: !!${VALUE_A}!!\nDB: !!${VALUE_B}!!`)]);
    const res = await call(state, 'KbWrite', { article_id: 'a1', content: 'DB: [SECRET_2]', reason: 'tidy' });
    expect(res).toMatchObject({ type: 'Success', payload: { secrets_removed: 1 } });
    expect(state.vault.storedValues()).toEqual([VALUE_B]);
  });

  it('KbWrite that creates an article has no stored text to restore from', async () => {
    const state = fakeState([entry({ id: 'e1', notes: `Admin: !!${VALUE_A}!!` })]);
    const res = await call(state, 'KbWrite', { scope: 'asset', entry_id: 'e1', kind: 'facts', title: 'T', content: 'See [SECRET_1]' });
    expect(res.type).toBe('Success');
    expect(res.payload).not.toHaveProperty('secrets_removed');
    expect(state.vault.storedValues()).toEqual([]);
  });

  it('KbImportNotes carries tokens from the asset notes into each article', async () => {
    const state = fakeState([entry({ id: 'e1', notes: `## Access\nAdmin: !!${VALUE_A}!!\n## DB\nDB: !!${VALUE_B}!!` })]);
    const articles = [
      { title: 'Access', kind: 'facts', content: 'Admin: [SECRET_1]' },
      { title: 'DB', kind: 'facts', content: 'DB: [SECRET_2]' },
    ];
    const res = await call(state, 'KbImportNotes', { entry_id: 'e1', articles });
    expect(res.type).toBe('Success');
    expect(res.payload).not.toHaveProperty('secrets_removed');
    expect(state.vault.storedValues()).toEqual([VALUE_A, VALUE_B]);
  });

  it('EntryGetInfo without notes goes out as the handler made it, and a missing entry is refused as not found', async () => {
    const state = fakeState([entry({ id: 'e1', notes: `Admin: !!${VALUE_A}!!` })]);
    const res = await call(state, 'EntryGetInfo', { id: 'e1' });
    expect(res.type).toBe('Success');
    expect(res.payload).not.toHaveProperty('notes');
    const missing = await call(state, 'EntryGetDocument', { id: 'gone' });
    expect(missing).toMatchObject({ type: 'Error', payload: { code: 'NOT_FOUND', message: expect.stringContaining('No entry with id gone') } });
  });

  it('refuses a token when the entry has no notes yet', async () => {
    const state = fakeState([entry({ id: 'e1', notes: null })]);
    const res = await call(state, 'EntryUpdateNotes', { id: 'e1', notes: '[SECRET_1]' });
    expect(res.payload).toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  it('refuses a write with no text, or text of the wrong kind, before anything reads it', async () => {
    const state = fakeState([entry({ id: 'e1', notes: `Admin: !!${VALUE_A}!!` })]);
    const res = await call(state, 'EntryUpdateNotes', { id: 'e1' });
    expect(res).toEqual({ type: 'Error', payload: { code: 'INVALID_REQUEST', message: 'notes is required. Nothing was done.' } });
    const notList = await call(state, 'KbImportNotes', { entry_id: 'e1', articles: 'Access' });
    expect(notList).toEqual({ type: 'Error', payload: { code: 'INVALID_REQUEST', message: 'articles must be a list. Nothing was done.' } });
    const empty = await call(state, 'KbImportNotes', { entry_id: 'e1', articles: [] });
    expect(empty).toEqual({ type: 'Error', payload: { code: 'INVALID_ARGUMENT', message: 'articles must not be empty' } });
  });

  it('adds no secrets_removed to a write its handler refused', async () => {
    const state = fakeState([entry({ id: 'e1', notes: `Admin: !!${VALUE_A}!!` })]);
    const res = await call(state, 'DocumentUpdate', { id: 'e1', content: 'x', name: null });
    expect(res).toEqual({ type: 'Error', payload: { code: 'INVALID_TYPE', message: 'Entry is not a document type' } });
  });

  it('lets a write to a locked vault report the lock', async () => {
    const state = fakeState([entry({ id: 'e1', notes: `Admin: !!${VALUE_A}!!` })]);
    state.vault.lock();
    const res = await call(state, 'EntryUpdateNotes', { id: 'e1', notes: '[SECRET_9]' });
    expect(res.payload).toMatchObject({ code: 'VAULT_LOCKED' });
  });

  it('leaves text with no inline values as it is', async () => {
    const state = fakeState([entry({ id: 'e1', notes: 'Use {{secret:x|Root}} here; "!!" alone is fine' })]);
    const res = await call(state, 'EntryGetInfo', { id: 'e1', include_notes: true });
    expect((res.payload as { notes: string }).notes).toBe('Use {{secret:x|Root}} here; "!!" alone is fine');
  });
});
