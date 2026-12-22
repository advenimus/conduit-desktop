// @vitest-environment node
/**
 * Two vaults open at once, a personal vault "Work" and a team vault "Clinic", holding copies of the
 * same entries under the same ids. Entry and credential requests reach only the vault they name.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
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
const { SessionRegistry, MANUAL } = await import('../../services/session-record.js');
const { createEmbeddedSecret } = await import('../../services/secrets/embedded-secrets.js');
const { setActionSink } = await import('../../services/action-log/action-sink.js');
const { teamAuditEventOf } = await import('../../services/action-log/team-audit.js');
type Vault = InstanceType<typeof ConduitVault>;
type Question = import('../../services/approval-queue.js').Question;
type ActionRecord = import('../../services/action-log/action-record.js').ActionRecord;

const ASSET = '6f1c2f9e-1111-4c1a-8a1a-000000000001';
const CRED = '6f1c2f9e-1111-4c1a-8a1a-000000000002';
const WORK_ONLY = '6f1c2f9e-1111-4c1a-8a1a-000000000003';
const CLINIC_ONLY = '6f1c2f9e-1111-4c1a-8a1a-000000000004';
const COMMAND = '6f1c2f9e-1111-4c1a-8a1a-000000000005';
const WORK_PLAIN = 'work-plain-value-1';
const CLINIC_PLAIN = 'clinic-plain-value-2';
const AGENT = { id: 'agent-a', pid: 101, client: 'claude-code' };
const WORK = { id: 'lin-work', name: 'Work' };
const CLINIC = { id: 'tv-clinic', name: 'Clinic' };

let dir: string;
let work: Vault;
let clinic: Vault;
let workSecret: string;

function fill(vault: Vault, tag: string, plain: string) {
  vault.createEntry({ id: ASSET, name: `web-01 (${tag})`, entry_type: 'ssh', host: `${tag}.example.test`, notes: `Admin: !!${plain}!!` });
  vault.createEntry({ id: CRED, name: `Admin (${tag})`, entry_type: 'credential', username: `${tag}-admin`, password: `${tag}-pass` });
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-named-vault-'));
  work = new ConduitVault(path.join(dir, 'Work.conduit'));
  work.initialize('pw-for-tests');
  clinic = new ConduitVault(path.join(dir, 'clinic-team.conduit'));
  clinic.initialize('pw-for-tests');
  fill(work, 'work', WORK_PLAIN);
  fill(clinic, 'clinic', CLINIC_PLAIN);
  work.createEntry({ id: WORK_ONLY, name: 'db-01', entry_type: 'ssh', host: 'db.example.test' });
  clinic.createEntry({ id: CLINIC_ONLY, name: 'pacs-01', entry_type: 'ssh', host: 'pacs.example.test' });
  clinic.createEntry({ id: COMMAND, name: 'Backup now', entry_type: 'command', config: { command: 'backup', runAsMode: 'current' } });
  workSecret = createEmbeddedSecret(work as never, WORK_ONLY, 'Root', 'work-secret-value').id;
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
  const front = () => (registry.activeId() === CLINIC.id ? clinic : work);
  const commands: string[] = [];
  return {
    openVaults: registry,
    vault: work,
    currentVaultPath: work.getFilePath(),
    personalLockReason: null,
    teamVaultManager: {
      getActiveVaultId: () => (registry.activeId() === CLINIC.id ? CLINIC.id : null),
      getActiveVaultName: () => 'Clinic',
    },
    getActiveVault: front,
    approvalQueue: queue,
    mcpConnections: new SessionRegistry(),
    appSync: { hasConflictForEntry: vi.fn((_id: string, lineage?: string) => lineage === WORK.id) },
    authService: { getAuthState: () => ({ user: { id: 'user-1' }, profile: null }) },
    terminalManager: { listSessions: () => [], isAgentTerminal: () => false, isConnected: () => false },
    rdpManager: { get: () => undefined },
    vncManager: { get: () => undefined },
    webManager: { beforeAgentRequest: async () => {}, listSessions: () => [], getUrl: () => '', getFocusedFrameUrl: () => '' },
    destinationPins: { matches: () => false, pin: () => {} },
    commands,
    commandExecutor: {
      execute: (_id: string, config: { command: string }) => {
        commands.push(config.command);
        return Object.assign(new EventEmitter(), { isRunning: false, exitCode: 0, status: 'done', getOutput: () => 'ok', cancel: () => {} });
      },
      close: () => {},
    },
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

describe('a call names the vault it reads', () => {
  it('reads the entry from the vault it names, not the vault in front, and says which vault', async () => {
    const info = await ok('EntryGetInfo', { id: ASSET, vault: 'Work', include_notes: true });
    expect(info).toMatchObject({ id: ASSET, name: 'web-01 (work)', host: 'work.example.test', vault: WORK });
    const cred = await ok('CredentialGet', { id: CRED, vault: CLINIC.id });
    expect(cred).toMatchObject({ id: CRED, username: 'clinic-admin', vault: CLINIC });
  });

  it('with several vaults open, a call that leaves out vault is refused and lists them', async () => {
    for (const [type, payload] of [['EntryGetInfo', { id: ASSET }], ['CredentialGet', { id: CRED }], ['EntryUpdateNotes', { id: ASSET, notes: 'x' }]] as const) {
      expect(await refused(type, payload)).toEqual({
        code: 'VAULT_REQUIRED',
        message: 'Several vaults are open, so say which one with vault (its id or name). Open vaults: "Work" (id lin-work), "Clinic" (id tv-clinic).',
      });
    }
  });

  it('an entry that is not in the named vault is refused, never looked up in the other vault', async () => {
    expect(await refused('EntryGetInfo', { id: CLINIC_ONLY, vault: 'Work' })).toEqual({
      code: 'NOT_FOUND',
      message: `No entry with id ${CLINIC_ONLY} in the vault "Work" (id lin-work). List and search results say which vault each entry is in; name that vault.`,
    });
  });

  it('a vault that is not open is refused', async () => {
    expect(await refused('CredentialGet', { id: CRED, vault: 'Home' })).toMatchObject({ code: 'VAULT_NOT_OPEN' });
  });

  it('a soft-locked vault is refused with its reason', async () => {
    registry.setLockReason(WORK.id, 'open_elsewhere');
    expect(await refused('EntryGetInfo', { id: ASSET, vault: 'Work' })).toMatchObject({ code: 'VAULT_LOCKED', reason: 'open_elsewhere' });
  });

  it('has_conflict comes from the sync engine of the vault named', async () => {
    expect(await ok('EntryGetInfo', { id: ASSET, vault: 'Work' })).toMatchObject({ has_conflict: true });
    expect(state.appSync.hasConflictForEntry).toHaveBeenCalledWith(ASSET, WORK.id);
    expect(await ok('CredentialGet', { id: CRED, vault: 'Clinic' })).toMatchObject({ has_conflict: false });
  });

  it('a session id resolves to its entry only in the vault the session was opened from', async () => {
    state.mcpConnections.register({
      session_id: 's-clinic', name: 'web-01 (clinic)', connection_type: 'ssh', host: 'h', port: 22, status: 'connected', created_at: 0,
      origin: { vault: { kind: 'team', vaultId: CLINIC.id }, entryId: ASSET, openedBy: MANUAL },
    });
    expect(await ok('EntryGetInfo', { id: 's-clinic', vault: 'Clinic' })).toMatchObject({ name: 'web-01 (clinic)' });
    expect(await refused('EntryGetInfo', { id: 's-clinic', vault: 'Work' })).toEqual({
      code: 'WRONG_VAULT',
      message: 'Session s-clinic was opened from the vault "Clinic" (id tv-clinic), not from "Work". Name the vault the session came from.',
    });
  });
});

describe('lists and searches cover every open vault', () => {
  it('a search that names no vault searches every open vault, and each hit names its vault', async () => {
    const found = await ok('EntrySearch', { query: 'web-01', entry_type: null, limit: null });
    expect(found.entries.map((e: { name: string; vault: unknown }) => [e.name, e.vault])).toEqual([
      ['web-01 (work)', WORK],
      ['web-01 (clinic)', CLINIC],
    ]);
    expect(found.skipped_vaults).toEqual([]);
  });

  it('a locked vault is skipped and the result says so', async () => {
    registry.setLockReason(WORK.id, 'open_elsewhere');
    const found = await ok('EntryList', { entry_type: 'ssh', folder_id: null, tags: null, limit: null });
    expect(found.entries.map((e: { name: string }) => e.name)).toEqual(['pacs-01', 'web-01 (clinic)']);
    expect(found.skipped_vaults).toEqual([{ id: WORK.id, name: 'Work', reason: 'open_elsewhere' }]);
  });

  it('a list that names a vault lists only that vault', async () => {
    const listed = await ok('EntryList', { entry_type: 'ssh', folder_id: null, tags: null, limit: null, vault: 'Clinic' });
    expect(listed.entries.map((e: { name: string; vault: unknown }) => [e.name, e.vault])).toEqual([['pacs-01', CLINIC], ['web-01 (clinic)', CLINIC]]);
  });

  it('credentials of every open vault are listed with their vault, copies under the same id included', async () => {
    const listed = await ok('CredentialList');
    expect(listed.credentials.map((c: { id: string; username: string; vault: unknown }) => [c.id, c.username, c.vault])).toEqual([
      [CRED, 'work-admin', WORK],
      [CRED, 'clinic-admin', CLINIC],
    ]);
    expect(listed.skipped_vaults).toEqual([]);
  });

  it('with every open vault locked, a list is refused and names them', async () => {
    registry.setLockReason(WORK.id, 'open_elsewhere');
    registry.setLockReason(CLINIC.id, 'not_owner');
    expect(await refused('EntrySearch', { query: 'web' })).toEqual({
      code: 'VAULT_LOCKED',
      message: 'Every open vault is locked: "Work", "Clinic". Ask the user to unlock one in Conduit.',
    });
  });
});

describe('a write changes only the vault it names, and says which', () => {
  it('creates a credential in the named vault', async () => {
    const created = await ok('CredentialCreate', { name: 'new-login', username: 'u', password: 'p', domain: null, private_key: null, tags: [], vault: 'Work' });
    expect(created.vault).toEqual(WORK);
    expect(work.listCredentials().map((c) => c.name)).toContain('new-login');
    expect(clinic.listCredentials().map((c) => c.name)).not.toContain('new-login');
  });

  it('deletes the copy in the named vault only', async () => {
    const id = clinic.createEntry({ name: 'temp', entry_type: 'credential', username: 'x', password: 'y' }).id;
    work.createEntry({ id, name: 'temp', entry_type: 'credential', username: 'x', password: 'y' });
    expect(await ok('CredentialDelete', { id, vault: 'Clinic' })).toEqual({ success: true, vault: CLINIC });
    expect(() => clinic.getEntryMeta(id)).toThrow();
    expect(work.getEntryMeta(id).name).toBe('temp');
  });

  it('generates an SSH key into the named vault', async () => {
    const key = await ok('SshKeyGenerate', { name: 'deploy-key', type: 'ed25519', bits: null, curve: null, comment: null, tags: [], vault: 'Clinic' });
    expect(key.vault).toEqual(CLINIC);
    expect(clinic.getEntryMeta(key.credential_id).name).toBe('deploy-key');
    expect(() => work.getEntryMeta(key.credential_id)).toThrow();
  });

  it('creates and rotates a secret in the named vault', async () => {
    const made = await ok('SecretCreate', { owner_id: CLINIC_ONLY, label: 'Root', generate: true, vault: 'Clinic' });
    expect(made.vault).toEqual(CLINIC);
    expect(clinic.getEntryMeta(made.id).name).toBe('Root');
    expect(await refused('SecretRotate', { secret: made.id, generate: true, vault: 'Work' })).toMatchObject({ code: 'NOT_FOUND' });
    expect(await ok('SecretRotate', { secret: made.ref, generate: true, vault: 'Clinic' })).toMatchObject({ id: made.id, vault: CLINIC });
    expect(await ok('SecretDiscard', { secret: made.id, vault: 'Clinic' })).toMatchObject({ discarded: true, vault: CLINIC });
  });

  it('notes are masked from, and restored against, the named vault, never the one in front', async () => {
    const info = await ok('EntryGetInfo', { id: ASSET, vault: 'Work', include_notes: true });
    expect(info.notes).toBe('Admin: [SECRET_1]');
    const saved = await ok('EntryUpdateNotes', { id: ASSET, vault: 'Work', notes: 'Admin: [SECRET_1] (rotated monthly)' });
    expect(saved).toMatchObject({ id: ASSET, vault: WORK, secrets_removed: 0 });
    const workNotes = work.getEntryMeta(ASSET).notes ?? '';
    expect(workNotes).toContain('(rotated monthly)');
    expect(workNotes).not.toContain(CLINIC_PLAIN);
    expect(clinic.getEntryMeta(ASSET).notes).toBe(`Admin: !!${CLINIC_PLAIN}!!`);
  });

  it('runs the command entry of the named vault', async () => {
    expect(await refused('CommandExecute', { entry_id: COMMAND, timeout_ms: 1000, vault: 'Work' })).toMatchObject({ code: 'NOT_FOUND' });
    expect(await ok('CommandExecute', { entry_id: COMMAND, timeout_ms: 1000, vault: 'Clinic' })).toMatchObject({ output: 'ok' });
    expect(state.commands).toEqual(['backup']);
  });
});

describe('the approval question names the vault the call names', () => {
  it('asks about an external agent\'s call in the named vault, with the entry name from that vault', async () => {
    settings.external_agent_mode = 'ask';
    await ok('EntryGetInfo', { id: ASSET, vault: 'Work' });
    expect(questions.map((q) => [q.vault, q.detail])).toEqual([
      [{ id: work.getFilePath(), name: 'Work' }, expect.objectContaining({ type: 'tool_call', tool: 'entry_info', target: 'web-01 (work)' })],
    ]);
  });

  it('a search of every open vault asks once, naming every vault it reads', async () => {
    settings.external_agent_mode = 'ask';
    await ok('EntrySearch', { query: 'web' });
    expect(questions.map((q) => q.vault)).toEqual([{ id: `${work.getFilePath()}\n${CLINIC.id}`, name: 'Work and Clinic' }]);
  });

  it('asks to reveal a credential in the named vault, and shows that vault\'s value', async () => {
    const shown = await ok('CredentialGet', { id: CRED, vault: 'Clinic', reveal: true, purpose: 'read it out' });
    expect(questions.map((q) => [q.vault, q.detail])).toEqual([
      [{ id: CLINIC.id, name: 'Clinic' }, expect.objectContaining({ type: 'reveal', target_name: 'Admin (clinic)' })],
    ]);
    expect(shown).toMatchObject({ password: 'clinic-pass', revealed: true, vault: CLINIC });
  });

  it('a delete in a named team vault asks in that vault even while the personal vault is in front', async () => {
    registry.activate(WORK.id);
    const id = clinic.createEntry({ name: 'old login', entry_type: 'credential', username: 'x', password: 'y' }).id;
    answer = 'deny';
    expect(await refused('CredentialDelete', { id, vault: 'Clinic' })).toMatchObject({ code: 'APPROVAL_DENIED' });
    expect(questions.map((q) => [q.kind, q.vault, (q.detail as { target?: string }).target])).toEqual([['always_ask', { id: CLINIC.id, name: 'Clinic' }, 'old login']]);
  });
});

describe('the secret typing rule reads the vault the call names', () => {
  const open = (password: string | null, vault?: string) =>
    ({ connection_type: 'ssh', host: 'new.example.test', port: 22, credential_id: null, username: 'root', password, ...(vault ? { vault } : {}) });

  it('looks up a ref\'s secret in the named vault and asks there before typing it into a new server', async () => {
    answer = 'deny';
    expect(await refused('ConnectionOpen', open(`{{secret:${workSecret}}}`, 'Work'))).toMatchObject({ code: 'APPROVAL_DENIED' });
    expect(questions.map((q) => [q.vault, q.detail])).toEqual([
      [{ id: work.getFilePath(), name: 'Work' }, expect.objectContaining({ type: 'type_secret', secrets: [expect.objectContaining({ target_name: 'Root', owner_name: 'db-01' })] })],
    ]);
  });

  it('refuses a ref that is not in the named vault, and a ref with no vault named while several are open', async () => {
    expect(await refused('ConnectionOpen', open(`{{secret:${workSecret}}}`, 'Clinic'))).toMatchObject({ code: 'SECRET_REF_ERROR' });
    expect(await refused('ConnectionOpen', open(`{{secret:${workSecret}}}`))).toMatchObject({ code: 'VAULT_REQUIRED' });
    expect(questions).toEqual([]);
  });

  it('a stored credential by id signs in only from the named vault', async () => {
    expect(await refused('ConnectionOpen', { ...open(null), credential_id: CLINIC_ONLY, vault: 'Work' })).toMatchObject({ code: 'NOT_FOUND' });
    expect(await refused('ConnectionOpen', { ...open(null), credential_id: CRED })).toMatchObject({ code: 'VAULT_REQUIRED' });
  });
});

describe('the action log records the vault the call names', () => {
  it('records the named vault and the entry name from it', async () => {
    await ok('EntryGetInfo', { id: ASSET, vault: 'Work' });
    expect(records.map((r) => [r.vault, r.asset?.name])).toEqual([[{ id: work.getFilePath(), name: 'Work', kind: 'personal' }, 'web-01 (work)']]);
  });

  it('a change in a named team vault goes to that team\'s audit log while the personal vault is in front', async () => {
    registry.activate(WORK.id);
    await ok('CredentialCreate', { name: 'audited', username: 'u', password: 'p', domain: null, private_key: null, tags: [], vault: 'Clinic' });
    expect(records.map((r) => r.vault)).toEqual([{ id: CLINIC.id, name: 'Clinic', kind: 'team' }]);
    expect(teamAuditEventOf(records[0])).toMatchObject({ action: 'entry_create', teamVaultId: CLINIC.id });
  });

  it('a search of every open vault keeps every vault\'s secret values out of the record', async () => {
    clinic.createEntry({ name: 'clinic secret', entry_type: 'credential', username: 'c', password: 'clinic-only-value-77' });
    await ok('EntrySearch', { query: 'work-secret-value clinic-only-value-77' });
    expect(records).toHaveLength(1);
    expect(JSON.stringify(records[0])).not.toMatch(/work-secret-value|clinic-only-value-77/);
  });

  it('a refused call records no vault', async () => {
    await refused('EntryGetInfo', { id: ASSET });
    expect(records.map((r) => [r.vault, r.result, r.error_code])).toEqual([[null, 'failed', 'VAULT_REQUIRED']]);
  });
});
