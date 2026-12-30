// @vitest-environment node
/**
 * Two vaults open at once, a personal vault "Work" and a team vault "Clinic", holding copies of the
 * same document, asset and knowledge article under the same ids. Document and knowledge base
 * requests reach only the vault they name; a knowledge search that names none reads every open vault.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const settings = vi.hoisted(() => ({ allow_external_agents: true, external_agent_mode: 'full_auto', full_auto_allowed: true }));
vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ ...settings }), fullAutoAllowed: () => settings.full_auto_allowed === true }));

const { handleRequest } = await import('../server.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
const { clearSecretScrubber } = await import('../secret-guard.js');
const { ConduitVault } = await import('../../services/vault/vault.js');
const { OpenVaultRegistry } = await import('../../services/open-vaults.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { SessionRegistry } = await import('../../services/session-record.js');
const { createArticle } = await import('../../services/knowledge/kb-store.js');
const { readKb } = await import('../../services/knowledge/kb-model.js');
const { setActionSink } = await import('../../services/action-log/action-sink.js');
const { teamAuditEventOf } = await import('../../services/action-log/team-audit.js');
type Vault = InstanceType<typeof ConduitVault>;
type KbVault = import('../../services/knowledge/kb-store.js').KbVault;
type Question = import('../../services/approval-queue.js').Question;
type ActionRecord = import('../../services/action-log/action-record.js').ActionRecord;

const ASSET = '7a2d3e4f-2222-4c1a-8a1a-000000000001';
const DOC = '7a2d3e4f-2222-4c1a-8a1a-000000000002';
const WORK_ONLY = '7a2d3e4f-2222-4c1a-8a1a-000000000003';
const WORK_PLAIN = 'work-plain-value-1';
const CLINIC_PLAIN = 'clinic-plain-value-2';
const AGENT = { id: 'agent-a', pid: 101, client: 'claude-code' };
const WORK = { id: 'lin-work', name: 'Work' };
const CLINIC = { id: 'tv-clinic', name: 'Clinic' };
const EDITOR = { kind: 'user' as const, name: 'Pat' };

let dir: string;
let work: Vault;
let clinic: Vault;
let article: string;
let clinicFolder: string;

function fill(vault: Vault, tag: string, plain: string) {
  vault.createEntry({ id: ASSET, name: `web-01 (${tag})`, entry_type: 'ssh', host: `${tag}.example.test`, notes: `Admin: !!${plain}!!` });
  vault.createEntry({ id: DOC, name: `Runbook (${tag})`, entry_type: 'document', config: { content: `Restart ${tag}. Key: !!${plain}!!` } });
}

/** The same article in both vaults under one id, as a vault copy holds it. */
function copyArticle(from: Vault, to: Vault, id: string, content: string) {
  const entry = from.getEntryMeta(id);
  to.createEntry({ id, name: entry.name.replace('work', 'clinic'), entry_type: 'document', parent_entry_id: ASSET, config: { ...entry.config, content } });
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-named-vault-kb-'));
  work = new ConduitVault(path.join(dir, 'Work.conduit'));
  work.initialize('pw-for-tests');
  clinic = new ConduitVault(path.join(dir, 'clinic-team.conduit'));
  clinic.initialize('pw-for-tests');
  fill(work, 'work', WORK_PLAIN);
  fill(clinic, 'clinic', CLINIC_PLAIN);
  work.createEntry({ id: WORK_ONLY, name: 'db-01', entry_type: 'ssh', host: 'db.example.test' });
  clinicFolder = clinic.createFolder({ name: 'Imaging' }).id;
  article = createArticle(work as unknown as KbVault, {
    scope: 'asset', entry_id: ASSET, kind: 'troubleshooting', title: 'DNS fix (work)', content: 'Flush dns on work.',
  }, EDITOR).id;
  copyArticle(work, clinic, article, `Flush dns on clinic. Key: !!${CLINIC_PLAIN}!!`);
});

afterAll(() => {
  work.lock();
  clinic.lock();
  fs.rmSync(dir, { recursive: true, force: true });
});

let questions: Question[];
let answer: 'once' | 'deny';
let records: ActionRecord[];
let registry: InstanceType<typeof OpenVaultRegistry<Vault>>;

function makeState() {
  registry = new OpenVaultRegistry<Vault>();
  registry.open({ id: WORK.id, kind: 'personal', vault: work });
  registry.open({ id: CLINIC.id, kind: 'team', vault: clinic, name: 'Clinic', teamId: 'team-1' });
  const queue = new ApprovalQueue();
  queue.setNotifier({
    asked: (q) => {
      questions.push(q);
      queue.answer(q.request_id, { choice: answer, note: null });
    },
    answered: () => {},
  });
  return {
    openVaults: registry,
    vault: work,
    currentVaultPath: work.getFilePath(),
    personalLockReason: null,
    teamVaultManager: {
      getActiveVaultId: () => (registry.activeId() === CLINIC.id ? CLINIC.id : null),
      getActiveVaultName: () => 'Clinic',
    },
    getActiveVault: () => (registry.activeId() === CLINIC.id ? clinic : work),
    approvalQueue: queue,
    mcpConnections: new SessionRegistry(),
    appSync: { hasConflictForEntry: () => false },
    authService: { getAuthState: () => ({ user: { id: 'user-1' }, profile: null }) },
    terminalManager: { listSessions: () => [], isAgentTerminal: () => false, isConnected: () => false },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [], getUrl: () => '' },
  };
}

let state: ReturnType<typeof makeState>;

beforeEach(() => {
  resetSessionClaimsForTest();
  clearSecretScrubber();
  settings.external_agent_mode = 'full_auto';
  questions = [];
  answer = 'once';
  records = [];
  setActionSink((r) => records.push(r));
  state = makeState();
});

const call = (type: string, payload: Record<string, unknown> = {}) =>
  handleRequest({ type, payload, agent: AGENT }, state as unknown as Parameters<typeof handleRequest>[1]);

async function ok(type: string, payload: Record<string, unknown> = {}) {
  const res = await call(type, payload);
  expect([type, res.type, res.payload]).toMatchObject([type, 'Success', expect.anything()]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test reads of loosely typed results
  return res.payload as Record<string, any>;
}

async function refused(type: string, payload: Record<string, unknown> = {}) {
  const res = await call(type, payload);
  expect([type, res.type]).toEqual([type, 'Error']);
  return res.payload as { code: string; message: string };
}

const contentOf = (vault: Vault, id: string) => (vault.getEntryMeta(id).config as { content?: string }).content ?? '';
const notFound = (id: string, vault: { id: string; name: string }) => ({
  code: 'NOT_FOUND',
  message: `No entry with id ${id} in the vault "${vault.name}" (id ${vault.id}). List and search results say which vault each entry is in; name that vault.`,
});
const VAULT_REQUIRED = {
  code: 'VAULT_REQUIRED',
  message: 'Several vaults are open, so say which one with vault (its id or name). Open vaults: "Work" (id lin-work), "Clinic" (id tv-clinic).',
};

describe('documents are read and changed in the vault the call names', () => {
  it('reads the named vault\'s copy of a document, masked against that vault, and says which vault', async () => {
    const doc = await ok('EntryGetDocument', { id: DOC, vault: 'Clinic' });
    expect(doc).toMatchObject({ id: DOC, name: 'Runbook (clinic)', content: 'Restart clinic. Key: [SECRET_1]', vault: CLINIC });
  });

  it('with several vaults open, a document call that leaves out vault is refused and lists them', async () => {
    expect(await refused('EntryGetDocument', { id: DOC })).toEqual(VAULT_REQUIRED);
    expect(await refused('DocumentUpdate', { id: DOC, content: 'x', name: null })).toEqual(VAULT_REQUIRED);
    expect(await refused('DocumentCreate', { name: 'n', content: 'x', folder_id: null, tags: [] })).toEqual(VAULT_REQUIRED);
  });

  it('a document that is not in the named vault is refused, never looked up in the other vault', async () => {
    expect(await refused('EntryGetDocument', { id: WORK_ONLY, vault: 'Clinic' })).toEqual(notFound(WORK_ONLY, CLINIC));
    expect(await refused('DocumentUpdate', { id: WORK_ONLY, content: 'x', name: null, vault: 'Clinic' })).toEqual(notFound(WORK_ONLY, CLINIC));
  });

  it('creates a document in the named vault only, and says which vault', async () => {
    const created = await ok('DocumentCreate', { name: 'Clinic notes', content: 'hello', folder_id: null, tags: [], vault: 'Clinic' });
    expect(created.vault).toEqual(CLINIC);
    expect(clinic.getEntryMeta(created.id).name).toBe('Clinic notes');
    expect(() => work.getEntryMeta(created.id)).toThrow();
  });

  it('creates a document in a folder only when the folder is in the named vault', async () => {
    const created = await ok('DocumentCreate', { name: 'Filed', content: 'x', folder_id: clinicFolder, tags: [], vault: 'Clinic' });
    expect(clinic.getEntryMeta(created.id).folder_id).toBe(clinicFolder);
    expect(await refused('DocumentCreate', { name: 'Filed', content: 'x', folder_id: clinicFolder, tags: [], vault: 'Work' })).toEqual({
      code: 'NOT_FOUND',
      message: `No folder with id ${clinicFolder} in the vault "Work" (id lin-work). List results say which vault each folder is in; name that vault.`,
    });
  });

  it('updates the named vault\'s copy only, restoring tokens from that vault, and says which vault', async () => {
    const saved = await ok('DocumentUpdate', { id: DOC, content: 'Restart work. Key: [SECRET_1] (monthly)', name: null, vault: 'Work' });
    expect(saved).toMatchObject({ id: DOC, vault: WORK, secrets_removed: 0 });
    expect(contentOf(work, DOC)).toContain('(monthly)');
    expect(contentOf(work, DOC)).not.toContain(CLINIC_PLAIN);
    expect(contentOf(clinic, DOC)).toBe(`Restart clinic. Key: !!${CLINIC_PLAIN}!!`);
  });
});

describe('a knowledge search covers every open vault', () => {
  it('searches every open vault when it names none, and each hit names its vault', async () => {
    const found = await ok('KbSearch', { query: 'dns' });
    expect(found.results.map((r: { id: string; title: string; vault: unknown }) => [r.id, r.title, r.vault])).toEqual([
      [article, 'DNS fix (work)', WORK],
      [article, 'DNS fix (clinic)', CLINIC],
    ]);
    expect(found.skipped_vaults).toEqual([]);
  });

  it('keeps its kind filter and its need for a query across every vault', async () => {
    expect((await ok('KbSearch', { query: 'dns', kind: 'playbook' })).results).toEqual([]);
    expect((await ok('KbSearch', { query: 'dns', kind: 'troubleshooting' })).results).toHaveLength(2);
    expect(await refused('KbSearch', { query: '  ' })).toEqual({ code: 'INVALID_ARGUMENT', message: 'query is required' });
  });

  it('ranks hits of every vault together, best first', async () => {
    const weaker = createArticle(work as unknown as KbVault, { scope: 'vault', kind: 'playbook', title: 'Weekly', content: 'rank probe' }, EDITOR).id;
    const better = createArticle(clinic as unknown as KbVault, { scope: 'vault', kind: 'playbook', title: 'Rank probe', content: 'rank probe' }, EDITOR).id;
    const found = await ok('KbSearch', { query: 'rank probe' });
    expect(found.results.map((r: { id: string; vault: unknown }) => [r.id, r.vault])).toEqual([[better, CLINIC], [weaker, WORK]]);
    work.deleteEntry(weaker);
    clinic.deleteEntry(better);
  });

  it('masks each vault\'s own secrets in its snippets', async () => {
    const found = await ok('KbSearch', { query: 'flush' });
    expect(JSON.stringify(found)).not.toContain(CLINIC_PLAIN);
  });

  it('a locked vault is skipped and the result says so', async () => {
    registry.setLockReason(WORK.id, 'open_elsewhere');
    const found = await ok('KbSearch', { query: 'dns' });
    expect(found.results.map((r: { vault: unknown }) => r.vault)).toEqual([CLINIC]);
    expect(found.skipped_vaults).toEqual([{ id: WORK.id, name: 'Work', reason: 'open_elsewhere' }]);
  });

  it('a search that names a vault searches only that vault', async () => {
    const found = await ok('KbSearch', { query: 'dns', vault: 'Clinic' });
    expect(found.results.map((r: { title: string; vault: unknown }) => [r.title, r.vault])).toEqual([['DNS fix (clinic)', CLINIC]]);
  });

  it('a search about one asset needs its vault, and reads only that vault', async () => {
    expect(await refused('KbSearch', { query: 'dns', entry_id: ASSET })).toEqual(VAULT_REQUIRED);
    const found = await ok('KbSearch', { query: 'dns', entry_id: ASSET, vault: 'Work' });
    expect(found.results.map((r: { title: string; vault: unknown }) => [r.title, r.vault])).toEqual([['DNS fix (work)', WORK]]);
  });

  it('with every open vault locked, a search is refused and names them', async () => {
    registry.setLockReason(WORK.id, 'open_elsewhere');
    registry.setLockReason(CLINIC.id, 'not_owner');
    expect(await refused('KbSearch', { query: 'dns' })).toEqual({
      code: 'VAULT_LOCKED',
      message: 'Every open vault is locked: "Work", "Clinic". Ask the user to unlock one in Conduit.',
    });
  });
});

describe('knowledge reads name the vault they read', () => {
  it('reads the named vault\'s copy of an article, masked against that vault, and says which vault', async () => {
    const read = await ok('KbRead', { article_id: article, vault: 'Clinic' });
    expect(read).toMatchObject({ id: article, title: 'DNS fix (clinic)', content: 'Flush dns on clinic. Key: [SECRET_1]', vault: CLINIC });
  });

  it('lists the articles for an asset in the named vault, and says which vault', async () => {
    const context = await ok('KbContext', { entry_id: ASSET, vault: 'Work' });
    expect(context.articles.map((a: { title: string }) => a.title)).toEqual(['DNS fix (work)']);
    expect(context.vault).toEqual(WORK);
  });

  it('lists the articles for a folder only when the folder is in the named vault', async () => {
    expect(await ok('KbContext', { folder_id: clinicFolder, vault: 'Clinic' })).toMatchObject({ vault: CLINIC });
    expect(await refused('KbContext', { folder_id: clinicFolder, vault: 'Work' })).toEqual({
      code: 'NOT_FOUND',
      message: `No folder with id ${clinicFolder} in the vault "Work" (id lin-work). List results say which vault each folder is in; name that vault.`,
    });
  });

  it('an article or asset that is not in the named vault is refused, never looked up in the other vault', async () => {
    expect(await refused('KbRead', { article_id: WORK_ONLY, vault: 'Clinic' })).toEqual(notFound(WORK_ONLY, CLINIC));
    expect(await refused('KbContext', { entry_id: WORK_ONLY, vault: 'Clinic' })).toEqual(notFound(WORK_ONLY, CLINIC));
  });

  it('with several vaults open, a knowledge read or write that leaves out vault is refused and lists them', async () => {
    for (const [type, payload] of [
      ['KbRead', { article_id: article }], ['KbContext', { entry_id: ASSET }], ['KbWrite', { scope: 'vault', kind: 'playbook', title: 't', content: 'c' }],
      ['KbLog', { entry_id: ASSET, text: 't' }], ['KbVerify', { article_id: article }], ['KbArchive', { article_id: article }],
      ['KbImportNotes', { entry_id: ASSET, articles: [] }], ['KbDismissMigration', { entry_id: ASSET }],
    ] as const) {
      expect(await refused(type, payload)).toEqual(VAULT_REQUIRED);
    }
  });
});

describe('knowledge writes change only the vault they name, and say which', () => {
  it('creates a vault playbook in the named vault', async () => {
    const created = await ok('KbWrite', { scope: 'vault', kind: 'playbook', title: 'Patching', content: 'Patch on Tuesdays.', vault: 'Clinic' });
    expect(created.vault).toEqual(CLINIC);
    expect(readKb(clinic.getEntryMeta(created.id).config)?.kind).toBe('playbook');
    expect(() => work.getEntryMeta(created.id)).toThrow();
  });

  it('updates the named vault\'s copy of an article only, restoring tokens from that vault', async () => {
    const saved = await ok('KbWrite', { article_id: article, content: 'Flush dns on clinic. Key: [SECRET_1] (checked)', vault: 'Clinic' });
    expect(saved).toMatchObject({ id: article, vault: CLINIC, secrets_removed: 0 });
    expect(contentOf(clinic, article)).toContain('(checked)');
    expect(contentOf(work, article)).toBe('Flush dns on work.');
  });

  it('logs, verifies and archives in the named vault only', async () => {
    const logged = await ok('KbLog', { entry_id: ASSET, text: 'Rebooted', vault: 'Clinic' });
    expect(logged.vault).toEqual(CLINIC);
    expect(clinic.getEntryMeta(logged.id).parent_entry_id).toBe(ASSET);
    expect(() => work.getEntryMeta(logged.id)).toThrow();

    expect(await ok('KbVerify', { article_id: article, still_true: false, note: 'wrong host', vault: 'Work' })).toMatchObject({ id: article, vault: WORK });
    expect(readKb(work.getEntryMeta(article).config)?.status).toBe('needs_review');
    expect(readKb(clinic.getEntryMeta(article).config)?.status).toBe('active');

    expect(await ok('KbArchive', { article_id: article, vault: 'Clinic' })).toMatchObject({ id: article, vault: CLINIC });
    expect(readKb(clinic.getEntryMeta(article).config)?.status).toBe('archived');
    expect(readKb(work.getEntryMeta(article).config)?.status).toBe('needs_review');
  });

  it('imports an asset\'s notes in the named vault, restoring tokens from that vault\'s notes', async () => {
    const imported = await ok('KbImportNotes', {
      entry_id: ASSET, articles: [{ title: 'Admin login', kind: 'facts', content: 'Admin: [SECRET_1]' }], notes_after: 'keep', vault: 'Work',
    });
    expect(imported.vault).toEqual(WORK);
    const [made] = imported.created as { id: string }[];
    expect(contentOf(work, made.id)).not.toContain(CLINIC_PLAIN);
    expect(contentOf(work, made.id)).not.toContain('[SECRET_1]');
    expect(() => clinic.getEntryMeta(made.id)).toThrow();
  });

  it('dismisses the notes move in the named vault, and says which vault', async () => {
    expect(await ok('KbDismissMigration', { entry_id: ASSET, vault: 'Clinic' })).toEqual({ id: ASSET, dismissed: true, vault: CLINIC });
  });

  it('an article that is not in the named vault is not changed in the other vault', async () => {
    expect(await refused('KbWrite', { article_id: WORK_ONLY, content: 'x', vault: 'Clinic' })).toEqual(notFound(WORK_ONLY, CLINIC));
    expect(await refused('KbWrite', { scope: 'asset', entry_id: WORK_ONLY, kind: 'facts', title: 't', content: 'c', vault: 'Clinic' }))
      .toEqual(notFound(WORK_ONLY, CLINIC));
  });
});

describe('the approval question names the vault the call names', () => {
  it('asks about a document change in the named vault, with the document name from that vault', async () => {
    settings.external_agent_mode = 'ask';
    await ok('DocumentUpdate', { id: DOC, content: 'new', name: null, vault: 'Clinic' });
    expect(questions.map((q) => [q.vault, q.detail])).toEqual([
      [{ id: CLINIC.id, name: 'Clinic' }, expect.objectContaining({ type: 'tool_call', tool: 'document_update', target: 'Runbook (clinic)' })],
    ]);
  });

  it('a knowledge search of every open vault asks once, naming every vault it reads', async () => {
    settings.external_agent_mode = 'ask';
    await ok('KbSearch', { query: 'dns' });
    expect(questions.map((q) => q.vault)).toEqual([{ id: `${work.getFilePath()}\n${CLINIC.id}`, name: 'Work and Clinic' }]);
  });

  it('a denied document read in the named vault reads nothing', async () => {
    settings.external_agent_mode = 'ask';
    answer = 'deny';
    expect(await refused('EntryGetDocument', { id: DOC, vault: 'Work' })).toMatchObject({ code: 'APPROVAL_DENIED' });
    expect(questions.map((q) => q.vault)).toEqual([{ id: work.getFilePath(), name: 'Work' }]);
  });
});

describe('the action log records the vault the call names', () => {
  it('records the named vault and the article name from it', async () => {
    await ok('KbRead', { article_id: article, vault: 'Work' });
    expect(records.map((r) => [r.vault, r.asset?.name])).toEqual([[{ id: work.getFilePath(), name: 'Work', kind: 'personal' }, 'DNS fix (work)']]);
  });

  it('a document created in a named team vault goes to that team\'s audit log while the personal vault is in front', async () => {
    registry.activate(WORK.id);
    await ok('DocumentCreate', { name: 'audited', content: 'x', folder_id: null, tags: [], vault: 'Clinic' });
    expect(records.map((r) => r.vault)).toEqual([{ id: CLINIC.id, name: 'Clinic', kind: 'team' }]);
    expect(teamAuditEventOf(records[0])).toMatchObject({ teamVaultId: CLINIC.id });
  });

  it('a knowledge search of every open vault keeps every vault\'s secret values out of the record', async () => {
    await ok('KbSearch', { query: `${WORK_PLAIN} ${CLINIC_PLAIN}` });
    expect(records).toHaveLength(1);
    expect(JSON.stringify(records[0])).not.toMatch(new RegExp(`${WORK_PLAIN}|${CLINIC_PLAIN}`));
  });

  it('a refused call records no vault', async () => {
    await refused('KbRead', { article_id: article });
    expect(records.map((r) => [r.vault, r.result, r.error_code])).toEqual([[null, 'failed', 'VAULT_REQUIRED']]);
  });
});
