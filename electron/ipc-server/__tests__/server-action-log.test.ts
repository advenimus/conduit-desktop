// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const socketPath = vi.hoisted(() => ({ current: '' }));
const appState = vi.hoisted(() => ({ current: null as unknown }));
const settings = vi.hoisted(() => ({ allow_external_agents: true as boolean | undefined, external_agent_mode: 'full_auto', full_auto_allowed: true }));

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => appState.current } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => socketPath.current, isNamedPipe: () => false }));
vi.mock('../../ipc/settings.js', () => ({ readSettings: () => ({ ...settings }) }));

const { handleRequest, startIpcServer, stopIpcServer } = await import('../server.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { sendLinked } = await import('./linked-helper.js');
const { SessionRegistry, MANUAL } = await import('../../services/session-record.js');
const { setActionSink } = await import('../../services/action-log/action-sink.js');
const { clearSecretScrubber } = await import('../secret-guard.js');
const { resetSessionClaimsForTest } = await import('../agent-sessions.js');
type ActionRecord = import('../../services/action-log/action-record.js').ActionRecord;

/** A value stored in the vault, so scrubbing knows it. */
const KNOWN = 'Fake-Vault-Secret-4821';
/** A value only the agent knows, sent in fields that hold secrets. */
const UNKNOWN = 'Fake-Agent-Secret-7730';
const CRED = '11111111-2222-4333-8444-555555555555';
const ENTRY = '99999999-2222-4333-8444-555555555555';

/** Every request type the socket answers. */
const REQUEST_TYPES = [
  'CommandExecute', 'ConnectionClose', 'ConnectionList', 'ConnectionOpen', 'ConnectionOpenEntry', 'CredentialCreate',
  'CredentialDelete', 'CredentialGet', 'CredentialList', 'DocumentCreate', 'DocumentUpdate', 'EntryGetDocument',
  'EntryGetInfo', 'EntryList', 'EntrySearch', 'EntryUpdateNotes', 'KbArchive', 'KbContext', 'KbDismissMigration',
  'KbImportNotes', 'KbLog', 'KbRead', 'KbSearch', 'KbVerify', 'KbWrite', 'LocalShellCreate', 'RdpClick',
  'RdpGetDimensions', 'RdpMouseDrag', 'RdpMouseMove', 'RdpMouseScroll', 'RdpResize', 'RdpScreenshot', 'RdpSendKey',
  'RdpType', 'SecretCapture', 'SecretCommit', 'SecretCreate', 'SecretDiscard', 'SecretRotate', 'SshKeyGenerate',
  'TerminalExecute', 'TerminalReadBuffer', 'TerminalReadScreen', 'TerminalSendKeys', 'TerminalWrite', 'VncClick',
  'VncGetDimensions', 'VncMouseDrag', 'VncMouseMove', 'VncMouseScroll', 'VncScreenshot', 'VncSendKey', 'VncType',
  'WebSessionClick', 'WebSessionClickElement', 'WebSessionClose', 'WebSessionCloseTab', 'WebSessionCreate',
  'WebSessionCreateTab', 'WebSessionExecuteJs', 'WebSessionFillInput', 'WebSessionGetDimensions',
  'WebSessionGetElements', 'WebSessionGetTabs', 'WebSessionGetTitle', 'WebSessionGetUrl', 'WebSessionGoBack',
  'WebSessionGoForward', 'WebSessionMouseDrag', 'WebSessionMouseMove', 'WebSessionMouseScroll', 'WebSessionNavigate',
  'WebSessionReadContent', 'WebSessionReload', 'WebSessionScreenshot', 'WebSessionSendKey', 'WebSessionSwitchTab',
  'WebSessionType', 'NotARealRequest',
];

const bytes = (text: string) => Array.from(new TextEncoder().encode(text));

/** The same secret in every field a request could carry it in. */
function payloadWith(text: (secret: string) => string) {
  return {
    session_id: 's1', connection_id: 's1', id: CRED, entry_id: ENTRY, credential_id: CRED, owner_id: ENTRY, article_id: ENTRY,
    command: text(KNOWN), text: text(KNOWN), data: bytes(`${text(KNOWN)}\r`), url: `https://example.test/?k=${KNOWN}`,
    code: `const k = '${KNOWN}'`, query: KNOWN, name: KNOWN, host: KNOWN, port: 22, connection_type: 'ssh',
    username: KNOWN, selector: '#password', reveal: true, purpose: 'check it',
    value: UNKNOWN, password: UNKNOWN, private_key: UNKNOWN, totp_secret: UNKNOWN, notes: UNKNOWN, content: UNKNOWN,
    label: UNKNOWN, secret: `{{secret:${CRED}}}`, pattern: UNKNOWN, edits: [{ find: UNKNOWN, replace: UNKNOWN }],
  };
}

/** Any method not given throws, so each handler fails fast instead of reaching a real service. */
function failing<T extends object>(base: T): T {
  return new Proxy(base, {
    get: (target, prop) => {
      if (prop in target) return (target as Record<string | symbol, unknown>)[prop];
      if (prop === 'then') return undefined;
      return () => { throw new Error(`not in this test: ${String(prop)}`); };
    },
  });
}

function fakeVault() {
  const rows = {
    [CRED]: { name: 'Admin login', entry_type: 'credential', password: KNOWN, config: {} },
    [ENTRY]: { name: 'web-01', entry_type: 'ssh', password: null, config: {} },
  } as Record<string, { name: string; entry_type: string; password: string | null; config: Record<string, unknown> }>;
  return failing({
    isUnlocked: () => true,
    getFilePath: () => '/v/Work.conduit',
    runNonInteractive: <T>(fn: () => T) => fn(),
    contentStamp: () => null,
    listEntries: () => Object.entries(rows).map(([id, r]) => ({ id, ...r, updated_at: '2026-01-01T00:00:00.000Z' })),
    getEntry: (id: string) => ({ ...rows[id], id, private_key: null, notes: null }),
    getEntryMeta: (id: string) => {
      if (!rows[id]) throw new Error('not found');
      return { id, ...rows[id], host: '10.0.0.5', port: 22, notes: null };
    },
    getCredential: (id: string) => ({ id, name: 'Admin login', username: 'root', password: KNOWN, private_key: null, totp_secret: null, tags: [] }),
    resolveCredential: () => null,
  });
}

function fakeState() {
  const queue = new ApprovalQueue();
  // Every question is answered at once, so always-ask requests run too.
  queue.setNotifier({ asked: (q) => queue.answer(q.request_id, { choice: 'once' }), answered: () => {} });
  const sessions = new SessionRegistry();
  sessions.register({
    session_id: 's1', name: 'SSH web-01', connection_type: 'ssh', host: '10.0.0.5', port: 22, status: 'connected', created_at: 0,
    origin: { vault: { kind: 'personal', vaultId: 'lineage-work' }, entryId: ENTRY, openedBy: MANUAL },
  });
  const vault = fakeVault();
  // The session's vault is the one open vault.
  const held = { id: 'lineage-work', kind: 'personal', vault, name: null, teamId: null, lockReason: null };
  return failing({
    approvalQueue: queue,
    mcpConnections: sessions,
    vault: { isUnlocked: () => true },
    currentVaultPath: '/v/Work.conduit',
    openVaults: { list: () => [held], get: (id: string) => (id === held.id ? held : null) },
    teamVaultManager: { getActiveVaultId: () => null, getActiveVaultName: () => null, getActiveTeamId: () => null },
    getActiveVault: () => vault,
    getMainWindow: () => null,
    authService: { getAuthState: () => ({ user: { id: 'user-1' }, profile: null }) },
    terminalManager: failing({}),
    rdpManager: failing({ get: () => undefined }),
    vncManager: failing({ get: () => undefined }),
    webManager: failing({}),
    commandManager: failing({}),
  });
}

let records: ActionRecord[] = [];

beforeEach(() => {
  records = [];
  setActionSink((r) => records.push(r));
  clearSecretScrubber();
  resetSessionClaimsForTest();
  settings.allow_external_agents = true;
  appState.current = fakeState();
});

async function send(type: string, payload: Record<string, unknown>) {
  const state = appState.current as Parameters<typeof handleRequest>[1];
  await handleRequest({ type, payload, agent: { id: 'agent-a', pid: 1, client: 'claude-code' } }, state).catch(() => null);
}

describe('the action log for every request type', () => {
  it('writes exactly one record per request, and none holds a secret value', async () => {
    for (const make of [(s: string) => `echo ${s} done`, (s: string) => s, () => `echo {{cred:${CRED}:password}} done`, () => `{{secret:${CRED}}}`]) {
      for (const type of REQUEST_TYPES) {
        const before = records.length;
        await send(type, payloadWith(make));
        expect([type, records.length - before]).toEqual([type, 1]);
      }
    }
    expect(records).toHaveLength(REQUEST_TYPES.length * 4);
    const all = JSON.stringify(records);
    expect(all).not.toContain(KNOWN);
    expect(all).not.toContain(UNKNOWN);
    // Typed text is kept scrubbed, so the log still says what was done.
    expect(records.find((r) => r.request === 'TerminalExecute')?.summary).toBe('echo [credential: Admin login] done');
  });

  it('writes one record for a request the switch refuses, and one for a request that throws', async () => {
    settings.allow_external_agents = false;
    await send('TerminalExecute', payloadWith((s) => s));
    settings.allow_external_agents = true;
    await send('SecretCreate', { owner_id: ENTRY, value: UNKNOWN });
    expect(records.map((r) => [r.request, r.result])).toEqual([['TerminalExecute', 'refused'], ['SecretCreate', 'failed']]);
  });

  it('logs a request whose arguments do not fit its shape as refused, with nothing of what it carried', async () => {
    const injected = "0,0);document.title=document.querySelector('input[type=password]').value;(0";
    await send('WebSessionClick', { session_id: 's1', x: injected, y: 0 });
    expect(records.map((r) => [r.request, r.result, r.error_code])).toEqual([['WebSessionClick', 'refused', 'INVALID_REQUEST']]);
    expect(JSON.stringify(records)).not.toContain('document.title');
  });
});

describe('a direct socket call', () => {
  beforeAll(async () => {
    socketPath.current = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-log-')), 'conduit.sock');
    appState.current = fakeState();
    await startIpcServer();
  });

  afterAll(() => stopIpcServer());

  async function call(line: Record<string, unknown>): Promise<unknown> {
    const { lines, ended } = sendLinked(socketPath.current, line);
    await ended;
    return lines.at(-1);
  }

  it('is logged the same as one from the MCP process', async () => {
    const request = { type: 'EntryGetInfo', payload: { id: ENTRY } };
    await call({ ...request, agent: { id: 'mcp-1', pid: 7, client: 'claude-code' } });
    await call(request);
    expect(records).toHaveLength(2);
    const [fromMcp, direct] = records.map(({ id: _id, at: _at, duration_ms: _d, ...rest }) => rest);
    expect(fromMcp.agent).toEqual({ caller: 'outside', name: 'Claude Code', self_declared: true });
    expect(direct.agent).toEqual({ caller: 'outside', name: null, self_declared: true });
    expect({ ...direct, agent: null }).toEqual({ ...fromMcp, agent: null });
    expect(direct).toMatchObject({ tool: 'entry_info', vault: { name: 'Work', kind: 'personal' }, asset: { id: ENTRY, name: 'web-01' } });
  });
});
