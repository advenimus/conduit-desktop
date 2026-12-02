// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSecretScrubber, guardSecrets } from '../secret-guard.js';
import { ApprovalQueue } from '../../services/approval-queue.js';
import { SessionRegistry, externalAgent, type SessionRecord } from '../../services/session-record.js';
import { successResponse } from '../ipc-response.js';

const ASSET = '10000000-0000-4000-8000-000000000001';
const OTHER_ASSET = '10000000-0000-4000-8000-000000000002';
const WEB_ASSET = '10000000-0000-4000-8000-000000000003';
const SECRET = '20000000-0000-4000-8000-000000000001';
const LOGIN = '20000000-0000-4000-8000-000000000002';
const WEB_SECRET = '20000000-0000-4000-8000-000000000003';
const VALUE = 'typed-value-for-tests';
const LOGIN_VALUE = 'linked-login-value';
const WEB_VALUE = 'web-login-value';

interface Row {
  name: string;
  entry_type: string;
  host: string | null;
  password: string | null;
  config: Record<string, unknown>;
}

function fakeVault(rows: Record<string, Row>) {
  return {
    isUnlocked: () => true,
    listEntries: () => Object.entries(rows).map(([id, r]) => ({ id, entry_type: r.entry_type, config: r.config })),
    getEntryMeta: (id: string) => {
      const r = rows[id];
      if (!r) throw new Error('not found');
      return { id, name: r.name, entry_type: r.entry_type, host: r.host, config: r.config };
    },
    resolveCredential: (id: string) => (id === OTHER_ASSET ? { source_entry_id: LOGIN } : null),
    getCredential: (id: string) => {
      const r = rows[id];
      if (!r) throw new Error('not found');
      return { id, name: r.name, username: 'svc-user', password: r.password, totp_secret: null, totp_algorithm: null, totp_digits: null, totp_period: null };
    },
  };
}

function setup() {
  const vault = fakeVault({
    [ASSET]: { name: 'web-01', entry_type: 'ssh', host: '10.0.0.1', password: null, config: {} },
    [OTHER_ASSET]: { name: 'db-01', entry_type: 'ssh', host: '10.0.0.2', password: null, config: {} },
    [WEB_ASSET]: { name: 'portal', entry_type: 'web', host: 'https://portal.example.com/login', password: null, config: {} },
    [SECRET]: { name: 'root', entry_type: 'credential', host: null, password: VALUE, config: { embedded: { owner_id: ASSET, label: 'root' } } },
    [LOGIN]: { name: 'db login', entry_type: 'credential', host: null, password: LOGIN_VALUE, config: {} },
    [WEB_SECRET]: { name: 'portal login', entry_type: 'credential', host: null, password: WEB_VALUE, config: { embedded: { owner_id: WEB_ASSET, label: 'portal login' } } },
  });
  const pages = new Map<string, string>();
  const sessions = new SessionRegistry();
  const approvals = new ApprovalQueue();
  const state = {
    getActiveVault: () => vault,
    vault: { isUnlocked: () => true },
    currentVaultPath: '/data/Work.conduit',
    teamVaultManager: { getActiveVaultId: () => null, getActiveVaultName: () => null },
    mcpConnections: sessions,
    webManager: {
      getUrl: (id: string): string => {
        const page = pages.get(id);
        if (page === undefined) throw new Error('not a web session');
        return page;
      },
    },
    approvalQueue: approvals,
  };
  const open = (sessionId: string, entryId: string | null, type = 'ssh', vaultPath = '/data/Work.conduit'): SessionRecord => {
    const record: SessionRecord = {
      session_id: sessionId, name: `${sessionId} name`, connection_type: type, host: '10.0.0.9', port: 22, status: 'connected', created_at: 0,
      origin: { vault: { kind: 'personal', path: vaultPath }, entryId, openedBy: externalAgent(null) },
    };
    sessions.register(record);
    return record;
  };
  return { state, approvals, open, pages, sessions };
}

const typed = (next: ReturnType<typeof vi.fn>) => next.mock.calls.map((c) => (c[0] as { payload: Record<string, unknown> }).payload);

beforeEach(() => clearSecretScrubber());

describe('secret typing rule in the guard', () => {
  it('asks before typing a secret into a session of another asset', async () => {
    const { state, approvals, open } = setup();
    open('s-other', OTHER_ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-other', command: `echo {{secret:${SECRET}}}` } }, state, next);
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    expect(next).not.toHaveBeenCalled();
    approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
    expect(typed(next)).toEqual([]);
  });

  it('types a secret into a session of its own asset without asking', async () => {
    const { state, approvals, open } = setup();
    open('s-own', ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    const res = await guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-own', command: `echo {{secret:${SECRET}|root}}` } }, state, next);
    expect(res).toMatchObject({ type: 'Success' });
    expect(typed(next)).toEqual([{ session_id: 's-own', command: `echo ${VALUE}` }]);
    expect(approvals.listPending()).toEqual([]);
  });

  it('types the credential an asset signs in with into that asset without asking, every field', async () => {
    const { state, approvals, open } = setup();
    open('s-db', OTHER_ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    await guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-db', command: `{{cred:${LOGIN}.username}} {{cred:${LOGIN}}}` } }, state, next);
    expect(typed(next)).toEqual([{ session_id: 's-db', command: `svc-user ${LOGIN_VALUE}` }]);
    expect(approvals.listPending()).toEqual([]);
  });

  it("asks for a credential the session's asset does not use, for a username as well as a password", async () => {
    const { state, approvals, open } = setup();
    open('s-own', ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    const pending = guardSecrets({ type: 'RdpType', payload: { connection_id: 's-own', text: `{{cred:${LOGIN}.username}}` } }, state, next);
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    expect(approvals.listPending()[0].detail).toMatchObject({ type: 'type_secret', secrets: [{ target_id: LOGIN, part: 'username' }] });
    approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    await pending;
    expect(next).not.toHaveBeenCalled();
  });

  it('asks before typing into a local shell, and Once then types the value', async () => {
    const { state, approvals, open } = setup();
    open('shell', null, 'local_shell');
    const next = vi.fn(async () => successResponse({ ok: true }));
    const pending = guardSecrets(
      { type: 'TerminalExecute', payload: { session_id: 'shell', command: `echo {{secret:${SECRET}}}` } },
      state,
      next,
      { agent: { id: 'a1', pid: 1, client: 'claude-code' } },
    );
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    const question = approvals.listPending()[0];
    expect(question).toMatchObject({
      kind: 'always_ask',
      choices: ['once', 'deny'],
      vault: { id: '/data/Work.conduit', name: 'Work' },
      agent_name: 'Claude Code',
      detail: {
        type: 'type_secret',
        secrets: [{ secret_kind: 'secret', target_id: SECRET, target_name: 'root', owner_name: 'web-01', part: 'value' }],
        destination: { kind: 'session', name: 'shell name', connection_type: 'local_shell', address: '10.0.0.9' },
      },
    });
    expect(JSON.stringify(question)).not.toContain(VALUE);
    expect(next).not.toHaveBeenCalled();
    approvals.answer(question.request_id, { choice: 'once' });
    expect(await pending).toMatchObject({ type: 'Success' });
    expect(typed(next)).toEqual([{ session_id: 'shell', command: `echo ${VALUE}` }]);
  });

  it("passes the user's Deny note back and types nothing", async () => {
    const { state, approvals, open } = setup();
    open('shell', null, 'local_shell');
    const next = vi.fn(async () => successResponse({ ok: true }));
    const pending = guardSecrets({ type: 'VncType', payload: { connection_id: 'shell', text: `{{secret:${SECRET}}}` } }, state, next);
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: 'not on my laptop' });
    const res = await pending;
    expect(res).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
    expect(JSON.stringify(res)).toContain('not on my laptop');
    expect(JSON.stringify(res)).not.toContain(VALUE);
    expect(next).not.toHaveBeenCalled();
  });

  it('refuses a session Conduit has no record of, without asking', async () => {
    const { state, approvals } = setup();
    const next = vi.fn();
    const res = await guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'nope', command: `{{secret:${SECRET}}}` } }, state, next);
    expect(res).toMatchObject({ type: 'Error', payload: { code: 'SECRET_REF_ERROR' } });
    expect(approvals.listPending()).toEqual([]);
    expect(next).not.toHaveBeenCalled();
  });

  it('asks for a session of an asset in another vault, even with the same entry id', async () => {
    const { state, approvals, open } = setup();
    open('s-elsewhere', ASSET, 'ssh', '/data/Home.conduit');
    const next = vi.fn();
    const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-elsewhere', command: `{{secret:${SECRET}}}` } }, state, next);
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    await pending;
    expect(next).not.toHaveBeenCalled();
  });

  it('asks only about the refs that are off their asset', async () => {
    const { state, approvals, open } = setup();
    open('s-own', ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-own', command: `{{secret:${SECRET}}} {{cred:${LOGIN}}}` } }, state, next);
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    expect(approvals.listPending()[0].detail).toMatchObject({ secrets: [{ target_id: LOGIN, secret_kind: 'credential', owner_name: null, part: 'password' }] });
    expect((approvals.listPending()[0].detail as { secrets: readonly unknown[] }).secrets).toHaveLength(1);
    approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
    await pending;
    expect(typed(next)).toEqual([{ session_id: 's-own', command: `${VALUE} ${LOGIN_VALUE}` }]);
  });

  describe('connection_open', () => {
    it('asks before typing a ref into the login of a server the caller named', async () => {
      const { state, approvals } = setup();
      const next = vi.fn(async () => successResponse({ session_id: 'new' }));
      const payload = { connection_type: 'ssh', host: '203.0.113.5', port: 22, username: 'root', password: `{{secret:${SECRET}}}`, credential_id: null };
      const pending = guardSecrets({ type: 'ConnectionOpen', payload }, state, next);
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      expect(approvals.listPending()[0].detail).toMatchObject({
        destination: { kind: 'new_connection', name: 'SSH 203.0.113.5:22', connection_type: 'ssh', address: '203.0.113.5:22' },
      });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      await pending;
      expect(typed(next)).toEqual([{ ...payload, password: VALUE }]);
    });

    it('asks before signing in to a server the caller named with a stored credential, and Deny opens nothing', async () => {
      const { state, approvals } = setup();
      const next = vi.fn(async () => successResponse({ session_id: 'new' }));
      const pending = guardSecrets({ type: 'ConnectionOpen', payload: { connection_type: 'rdp', host: '203.0.113.5', port: 3389, credential_id: LOGIN } }, state, next);
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      expect(approvals.listPending()[0].detail).toMatchObject({ secrets: [{ target_id: LOGIN, target_name: 'db login', part: 'login' }] });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
      expect(next).not.toHaveBeenCalled();
    });

    it('passes a credential id the vault does not have straight on, so the request reports it', async () => {
      const { state, approvals } = setup();
      const next = vi.fn(async () => successResponse({ ok: true }));
      await guardSecrets({ type: 'ConnectionOpen', payload: { connection_type: 'ssh', host: 'h', port: 22, credential_id: 'missing' } }, state, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(approvals.listPending()).toEqual([]);
    });

    it('opens a connection with no stored secret without asking', async () => {
      const { state, approvals } = setup();
      const next = vi.fn(async () => successResponse({ ok: true }));
      await guardSecrets({ type: 'ConnectionOpen', payload: { connection_type: 'ssh', host: 'h', port: 22, username: 'u', password: 'typed-by-hand' } }, state, next);
      expect(next).toHaveBeenCalledTimes(1);
      expect(approvals.listPending()).toEqual([]);
    });
  });

  describe('web pages', () => {
    it('types into a page on the site saved on the asset without asking', async () => {
      const { state, approvals, open, pages } = setup();
      open('w', WEB_ASSET, 'web');
      pages.set('w', 'https://portal.example.com/login?next=/');
      const next = vi.fn(async () => successResponse({ ok: true }));
      await guardSecrets({ type: 'WebSessionFillInput', payload: { session_id: 'w', selector: '#pw', value: `{{secret:${WEB_SECRET}}}` } }, state, next);
      expect(typed(next)).toEqual([{ session_id: 'w', selector: '#pw', value: WEB_VALUE }]);
      expect(approvals.listPending()).toEqual([]);
    });

    it("asks once the asset's session has moved to another site, and shows the page address", async () => {
      const { state, approvals, open, pages } = setup();
      open('w', WEB_ASSET, 'web');
      pages.set('w', 'https://collector.example.net/');
      const next = vi.fn(async () => successResponse({ ok: true }));
      const pending = guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, state, next);
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      expect(approvals.listPending()[0].detail).toMatchObject({ destination: { connection_type: 'web', address: 'https://collector.example.net/' } });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      await pending;
      expect(next).not.toHaveBeenCalled();
    });

    it('refuses a web session whose page cannot be read', async () => {
      const { state, open } = setup();
      open('w', WEB_ASSET, 'web');
      const next = vi.fn();
      const res = await guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, state, next);
      expect(res).toMatchObject({ type: 'Error', payload: { code: 'SECRET_REF_ERROR' } });
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('after the user answers Once', () => {
    it('types nothing when the page changed while the question was open', async () => {
      const { state, approvals, open, pages } = setup();
      open('w', null, 'web');
      pages.set('w', 'https://first.example.org/');
      const next = vi.fn();
      const pending = guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, state, next);
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      pages.set('w', 'https://second.example.org/');
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'DESTINATION_CHANGED' } });
      expect(next).not.toHaveBeenCalled();
    });

    it('types nothing when the session closed while the question was open', async () => {
      const { state, approvals, open, sessions } = setup();
      open('shell', null, 'local_shell');
      const next = vi.fn();
      const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } }, state, next);
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      sessions.delete('shell');
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'DESTINATION_CHANGED' } });
      expect(next).not.toHaveBeenCalled();
    });

    it('types nothing when the agent that asked has disconnected', async () => {
      const { state, approvals, open } = setup();
      open('shell', null, 'local_shell');
      const gone = new AbortController();
      const next = vi.fn();
      const pending = guardSecrets(
        { type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } },
        state,
        next,
        { agent: null, signal: gone.signal },
      );
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      gone.abort();
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'CALLER_GONE' } });
      expect(next).not.toHaveBeenCalled();
    });

    it('types nothing when the vault locked while the question was open', async () => {
      const { state, approvals, open } = setup();
      open('shell', null, 'local_shell');
      const next = vi.fn();
      const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } }, state, next);
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      state.getActiveVault().isUnlocked = () => false;
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'VAULT_LOCKED' } });
      expect(next).not.toHaveBeenCalled();
    });

    it('types nothing when another vault was opened while the question was open', async () => {
      const { state, approvals, open } = setup();
      open('shell', null, 'local_shell');
      const next = vi.fn();
      const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } }, state, next);
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      state.currentVaultPath = '/data/Home.conduit';
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'VAULT_LOCKED' } });
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('every tool that takes a ref', () => {
    const textRequests: Array<[string, string, Record<string, unknown>, string]> = [
      ['terminal_execute', 'TerminalExecute', { session_id: 'x' }, 'command'],
      ['rdp_type', 'RdpType', { connection_id: 'x' }, 'text'],
      ['vnc_type', 'VncType', { connection_id: 'x' }, 'text'],
      ['website_type', 'WebSessionType', { session_id: 'x' }, 'text'],
      ['website_fill_input', 'WebSessionFillInput', { session_id: 'x', selector: '#a' }, 'value'],
    ];

    it.each(textRequests)('%s asks off the asset and types on it', async (_tool, type, base, field) => {
      const { state, approvals, open, pages } = setup();
      const web = type.startsWith('WebSession');
      open('x', null, web ? 'web' : 'ssh');
      open('own', web ? WEB_ASSET : ASSET, web ? 'web' : 'ssh');
      pages.set('x', 'https://portal.example.com/');
      pages.set('own', 'https://portal.example.com/');
      const ref = `{{secret:${web ? WEB_SECRET : SECRET}}}`;
      const sessionField = 'session_id' in base ? 'session_id' : 'connection_id';
      const next = vi.fn(async () => successResponse({ ok: true }));

      const off = guardSecrets({ type, payload: { ...base, [field]: ref } }, state, next);
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      expect(await off).toMatchObject({ payload: { code: 'APPROVAL_DENIED' } });
      expect(next).not.toHaveBeenCalled();

      await guardSecrets({ type, payload: { ...base, [sessionField]: 'own', [field]: ref } }, state, next);
      expect(typed(next)).toEqual([{ ...base, [sessionField]: 'own', [field]: web ? WEB_VALUE : VALUE }]);
    });

    it('terminal_send_keys asks off the asset and types on it', async () => {
      const { state, approvals, open } = setup();
      open('x', null, 'local_shell');
      open('own', ASSET);
      const data = Array.from(new TextEncoder().encode(`{{secret:${SECRET}}}\r`));
      const next = vi.fn(async () => successResponse({ ok: true }));
      const off = guardSecrets({ type: 'TerminalSendKeys', payload: { session_id: 'x', data } }, state, next);
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      await off;
      expect(next).not.toHaveBeenCalled();
      await guardSecrets({ type: 'TerminalSendKeys', payload: { session_id: 'own', data } }, state, next);
      const sent = new TextDecoder().decode(Uint8Array.from(typed(next)[0].data as number[]));
      expect(sent).toBe(`${VALUE}\r`);
    });
  });
});
