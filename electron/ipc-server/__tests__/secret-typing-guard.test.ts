// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSecretScrubber, guardSecrets } from '../secret-guard.js';
import { ApprovalQueue } from '../../services/approval-queue.js';
import { SessionRegistry, externalAgent, type SessionRecord, type SessionVault } from '../../services/session-record.js';
import { successResponse } from '../ipc-response.js';
import { reachedVault } from './reached-vault-fake.js';
import { DestinationPins, memoryPinStorage } from '../../services/secrets/destination-pin.js';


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

const VAULT_KEY = Buffer.alloc(32, 7);

function fakeVault(rows: Record<string, Row>) {
  const logins: Record<string, string> = { [OTHER_ASSET]: LOGIN };
  return {
    rows,
    logins,
    getEncryptionKey: () => VAULT_KEY,
    isUnlocked: () => true,
    listEntries: () => Object.entries(rows).map(([id, r]) => ({ id, name: r.name, entry_type: r.entry_type, config: r.config, updated_at: '2026-01-01T00:00:00.000Z' })),
    getEntry: (id: string) => ({ password: rows[id].password, private_key: null }),
    getEntryMeta: (id: string) => {
      const r = rows[id];
      if (!r) throw new Error('not found');
      return { id, name: r.name, entry_type: r.entry_type, host: r.host, config: r.config };
    },
    resolveCredential: (id: string) => (logins[id] ? { source_entry_id: logins[id] } : null),
    getCredential: (id: string) => {
      const r = rows[id];
      if (!r) throw new Error('not found');
      return { id, name: r.name, username: 'svc-user', password: r.password, totp_secret: null, totp_algorithm: null, totp_digits: null, totp_period: null };
    },
  };
}

function setup({ pinned = true }: { pinned?: boolean } = {}) {
  const vault = fakeVault({
    [ASSET]: { name: 'web-01', entry_type: 'ssh', host: '10.0.0.1', password: null, config: {} },
    [OTHER_ASSET]: { name: 'db-01', entry_type: 'ssh', host: '10.0.0.2', password: null, config: {} },
    [WEB_ASSET]: { name: 'portal', entry_type: 'web', host: 'https://portal.example.com/login', password: null, config: {} },
    [SECRET]: { name: 'root', entry_type: 'credential', host: null, password: VALUE, config: { embedded: { owner_id: ASSET, label: 'root' } } },
    [LOGIN]: { name: 'db login', entry_type: 'credential', host: null, password: LOGIN_VALUE, config: {} },
    [WEB_SECRET]: { name: 'portal login', entry_type: 'credential', host: null, password: WEB_VALUE, config: { embedded: { owner_id: WEB_ASSET, label: 'portal login' } } },
  });
  const pages = new Map<string, string>();
  const frames = new Map<string, string | null>();
  const pins = new DestinationPins(memoryPinStorage());
  const sessions = new SessionRegistry();
  const approvals = new ApprovalQueue();
  const selected = { isUnlocked: (): boolean => true };
  const state = {
    getActiveVault: () => vault,
    vault: selected,
    currentVaultPath: '/data/Work.conduit',
    openVaults: { list: (kind?: string): { id: string; vault: unknown }[] => (kind === 'team' ? [] : [{ id: 'lin-work', vault: selected }]) },
    teamVaultManager: { getActiveVaultId: (): string | null => null, getActiveVaultName: (): string | null => null },
    mcpConnections: sessions,
    webManager: {
      getUrl: (id: string): string => {
        const page = pages.get(id);
        if (page === undefined) throw new Error('not a web session');
        return page;
      },
      getFocusedFrameUrl: (id: string): string | null => (frames.has(id) ? frames.get(id)! : state.webManager.getUrl(id)),
    },
    destinationPins: pins,
    approvalQueue: approvals,
  };
  /** The user saved every asset and secret of the fake vault on this device. */
  const pinAll = (ref: SessionVault = { kind: 'personal', vaultId: 'lin-work' }) => pins.pin(ref, vault, Object.keys(vault.rows));
  if (pinned) pinAll();
  const open = (
    sessionId: string,
    entryId: string | null,
    type = 'ssh',
    vault: SessionVault | null = { kind: 'personal', vaultId: 'lin-work' },
  ): SessionRecord => {
    const record: SessionRecord = {
      session_id: sessionId, name: `${sessionId} name`, connection_type: type, host: '10.0.0.9', port: 22, status: 'connected', created_at: 0,
      origin: { vault, entryId, openedBy: externalAgent(null) },
    };
    sessions.register(record);
    return record;
  };
  return { state, approvals, open, pages, frames, sessions, vault, pins, pinAll };
}

const typed = (next: ReturnType<typeof vi.fn>) => next.mock.calls.map((c) => (c[0] as { payload: Record<string, unknown> }).payload);

beforeEach(() => clearSecretScrubber());

describe('secret typing rule in the guard', () => {
  it('asks before typing a secret into a session of another asset', async () => {
    const { state, approvals, open } = setup();
    open('s-other', OTHER_ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-other', command: `echo {{secret:${SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    expect(next).not.toHaveBeenCalled();
    approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    const res = await pending;
    expect(res).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
    expect((res.payload as { message: string }).message).toBe('The user did not allow typing this secret here. Nothing was typed.');
    expect(typed(next)).toEqual([]);
  });

  it('types a secret into a session of its own asset without asking', async () => {
    const { state, approvals, open } = setup();
    open('s-own', ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    const res = await guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-own', command: `echo {{secret:${SECRET}|root}}` } }, state, next, { agent: null }, reachedVault(state));
    expect(res).toMatchObject({ type: 'Success' });
    expect(typed(next)).toEqual([{ session_id: 's-own', command: `echo ${VALUE}` }]);
    expect(approvals.listPending()).toEqual([]);
  });

  it('types the credential an asset signs in with into that asset without asking, every field', async () => {
    const { state, approvals, open } = setup();
    open('s-db', OTHER_ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    await guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-db', command: `{{cred:${LOGIN}.username}} {{cred:${LOGIN}}}` } }, state, next, { agent: null }, reachedVault(state));
    expect(typed(next)).toEqual([{ session_id: 's-db', command: `svc-user ${LOGIN_VALUE}` }]);
    expect(approvals.listPending()).toEqual([]);
  });

  it("asks for a credential the session's asset does not use, for a username as well as a password", async () => {
    const { state, approvals, open } = setup();
    open('s-own', ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    const pending = guardSecrets({ type: 'RdpType', payload: { connection_id: 's-own', text: `{{cred:${LOGIN}.username}}` } }, state, next, { agent: null }, reachedVault(state));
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
      reachedVault(state),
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
    const pending = guardSecrets({ type: 'VncType', payload: { connection_id: 'shell', text: `{{secret:${SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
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
    const res = await guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'nope', command: `{{secret:${SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
    expect(res).toMatchObject({ type: 'Error', payload: { code: 'SECRET_REF_ERROR' } });
    expect(approvals.listPending()).toEqual([]);
    expect(next).not.toHaveBeenCalled();
  });

  it('asks for a session of an asset in another vault, even with the same entry id', async () => {
    const { state, approvals, open } = setup();
    open('s-elsewhere', ASSET, 'ssh', { kind: 'personal', vaultId: 'lin-home' });
    const next = vi.fn();
    const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-elsewhere', command: `{{secret:${SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    await pending;
    expect(next).not.toHaveBeenCalled();
  });

  it('asks only about the refs that are off their asset', async () => {
    const { state, approvals, open } = setup();
    open('s-own', ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-own', command: `{{secret:${SECRET}}} {{cred:${LOGIN}}}` } }, state, next, { agent: null }, reachedVault(state));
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
      const pending = guardSecrets({ type: 'ConnectionOpen', payload }, state, next, { agent: null }, reachedVault(state));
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
      const pending = guardSecrets({ type: 'ConnectionOpen', payload: { connection_type: 'rdp', host: '203.0.113.5', port: 3389, credential_id: LOGIN } }, state, next, { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      expect(approvals.listPending()[0].detail).toMatchObject({ secrets: [{ target_id: LOGIN, target_name: 'db login', part: 'login' }] });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
      expect(next).not.toHaveBeenCalled();
    });

    it('asks before typing a ref into the user name of a server the caller named', async () => {
      const { state, approvals } = setup();
      const next = vi.fn(async () => successResponse({ session_id: 'new' }));
      const payload = { connection_type: 'vnc', host: '203.0.113.5', port: 5900, username: `{{cred:${LOGIN}.username}}`, password: 'x' };
      const pending = guardSecrets({ type: 'ConnectionOpen', payload }, state, next, { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      expect(approvals.listPending()[0].detail).toMatchObject({ secrets: [{ target_id: LOGIN, part: 'username' }] });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      await pending;
      expect(typed(next)).toEqual([{ ...payload, username: 'svc-user' }]);
    });

    it('passes a credential id the vault does not have straight on, so the request reports it', async () => {
      const { state, approvals } = setup();
      const next = vi.fn(async () => successResponse({ ok: true }));
      await guardSecrets({ type: 'ConnectionOpen', payload: { connection_type: 'ssh', host: 'h', port: 22, credential_id: 'missing' } }, state, next, { agent: null }, reachedVault(state));
      expect(next).toHaveBeenCalledTimes(1);
      expect(approvals.listPending()).toEqual([]);
    });

    it('opens a connection with no stored secret without asking', async () => {
      const { state, approvals } = setup();
      const next = vi.fn(async () => successResponse({ ok: true }));
      await guardSecrets({ type: 'ConnectionOpen', payload: { connection_type: 'ssh', host: 'h', port: 22, username: 'u', password: 'typed-by-hand' } }, state, next, { agent: null }, reachedVault(state));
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
      await guardSecrets({ type: 'WebSessionFillInput', payload: { session_id: 'w', selector: '#pw', value: `{{secret:${WEB_SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      expect(typed(next)).toEqual([{ session_id: 'w', selector: '#pw', value: WEB_VALUE }]);
      expect(approvals.listPending()).toEqual([]);
    });

    it("asks once the asset's session has moved to another site, and shows the page address", async () => {
      const { state, approvals, open, pages } = setup();
      open('w', WEB_ASSET, 'web');
      pages.set('w', 'https://collector.example.net/');
      const next = vi.fn(async () => successResponse({ ok: true }));
      const pending = guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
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
      const res = await guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      expect(res).toMatchObject({ type: 'Error', payload: { code: 'SECRET_REF_ERROR' } });
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe('destination pins on this device', () => {
    const HIGH = '20000000-0000-4000-8000-0000000000aa';
    const typeInto = async (s: ReturnType<typeof setup>, sessionId: string, command: string) => {
      const next = vi.fn(async () => successResponse({ ok: true }));
      const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: sessionId, command } }, s.state, next, { agent: null }, reachedVault(s.state));
      await vi.waitFor(() => expect(next.mock.calls.length + s.approvals.listPending().length).toBe(1));
      const asked = s.approvals.listPending().length === 1;
      if (asked) s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      await pending;
      return asked ? 'asked' : 'typed';
    };

    it('asks for a secret of its own asset when this device holds no pin, and Once pins it so the next one types', async () => {
      const s = setup({ pinned: false });
      s.open('s-own', ASSET);
      const next = vi.fn(async () => successResponse({ ok: true }));
      const first = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-own', command: `{{secret:${SECRET}}}` } }, s.state, next, { agent: null }, reachedVault(s.state));
      await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
      s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'once' });
      await first;
      expect(typed(next)).toEqual([{ session_id: 's-own', command: VALUE }]);
      expect(await typeInto(s, 's-own', `{{secret:${SECRET}}}`)).toBe('typed');
    });

    it('does not pin when the user denies', async () => {
      const s = setup({ pinned: false });
      s.open('s-own', ASSET);
      expect(await typeInto(s, 's-own', `{{secret:${SECRET}}}`)).toBe('asked');
      expect(await typeInto(s, 's-own', `{{secret:${SECRET}}}`)).toBe('asked');
    });

    it("asks once the asset's address changed after it was pinned", async () => {
      const s = setup();
      s.open('s-own', ASSET);
      s.vault.rows[ASSET].host = '203.0.113.9';
      expect(await typeInto(s, 's-own', `{{secret:${SECRET}}}`)).toBe('asked');
    });

    it('asks once the credential an asset signs in with was changed after it was pinned', async () => {
      const s = setup();
      s.vault.rows[HIGH] = { name: 'domain admin', entry_type: 'credential', host: null, password: 'domain-admin-value', config: {} };
      s.open('s-db', OTHER_ASSET);
      s.vault.logins[OTHER_ASSET] = HIGH;
      expect(await typeInto(s, 's-db', `{{cred:${HIGH}}}`)).toBe('asked');
    });

    it("asks once a secret's owner was pointed at another asset after it was pinned", async () => {
      const s = setup();
      s.open('s-db', OTHER_ASSET);
      s.vault.rows[SECRET].config = { embedded: { owner_id: OTHER_ASSET, label: 'root' } };
      expect(await typeInto(s, 's-db', `{{secret:${SECRET}}}`)).toBe('asked');
    });

    it("asks once a web asset's saved site changed after it was pinned, even on that new site", async () => {
      const s = setup();
      s.open('w', WEB_ASSET, 'web');
      s.vault.rows[WEB_ASSET].host = 'https://collector.example.net/';
      s.pages.set('w', 'https://collector.example.net/');
      const next = vi.fn(async () => successResponse({ ok: true }));
      const pending = guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, s.state, next, { agent: null }, reachedVault(s.state));
      await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
      s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      await pending;
      expect(next).not.toHaveBeenCalled();
    });

    it('asks for a session of another vault, whose pins this vault does not share', async () => {
      const s = setup();
      s.state.teamVaultManager.getActiveVaultId = () => 'team-1';
      s.state.teamVaultManager.getActiveVaultName = () => 'Ops';
      s.open('s', ASSET, 'ssh', { kind: 'team', vaultId: 'team-1' });
      expect(await typeInto(s, 's', `{{secret:${SECRET}}}`)).toBe('asked');
    });
  });

  describe('web frames', () => {
    it('asks when the focused frame is on another origin, though the top page is on the site, and shows the frame', async () => {
      const { state, approvals, open, pages, frames } = setup();
      open('w', WEB_ASSET, 'web');
      pages.set('w', 'https://portal.example.com/login');
      frames.set('w', 'https://widget.example.net');
      const next = vi.fn(async () => successResponse({ ok: true }));
      const pending = guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      expect(approvals.listPending()[0].detail).toMatchObject({ destination: { address: 'https://widget.example.net' } });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      await pending;
      expect(next).not.toHaveBeenCalled();
    });

    it('asks when no frame has focus', async () => {
      const { state, approvals, open, pages, frames } = setup();
      open('w', WEB_ASSET, 'web');
      pages.set('w', 'https://portal.example.com/login');
      frames.set('w', null);
      const next = vi.fn(async () => successResponse({ ok: true }));
      const pending = guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      await pending;
      expect(next).not.toHaveBeenCalled();
    });

    it('types into a focused frame on the site without asking', async () => {
      const { state, approvals, open, pages, frames } = setup();
      open('w', WEB_ASSET, 'web');
      pages.set('w', 'https://portal.example.com/login');
      frames.set('w', 'https://portal.example.com');
      const next = vi.fn(async () => successResponse({ ok: true }));
      await guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      expect(typed(next)).toEqual([{ session_id: 'w', text: WEB_VALUE }]);
      expect(approvals.listPending()).toEqual([]);
    });

    it('fills a field by the top page, which is where filling runs, whatever frame has focus', async () => {
      const { state, approvals, open, pages, frames } = setup();
      open('w', WEB_ASSET, 'web');
      pages.set('w', 'https://portal.example.com/login');
      frames.set('w', 'https://widget.example.net');
      const next = vi.fn(async () => successResponse({ ok: true }));
      await guardSecrets({ type: 'WebSessionFillInput', payload: { session_id: 'w', selector: '#pw', value: `{{secret:${WEB_SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      expect(typed(next)).toEqual([{ session_id: 'w', selector: '#pw', value: WEB_VALUE }]);
      expect(approvals.listPending()).toEqual([]);
    });
  });

  describe('after the user answers Once', () => {
    it('types nothing when the page changed while the question was open', async () => {
      const { state, approvals, open, pages } = setup();
      open('w', null, 'web');
      pages.set('w', 'https://first.example.org/');
      const next = vi.fn();
      const pending = guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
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
      const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      sessions.delete('shell');
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'DESTINATION_CHANGED' } });
      expect(next).not.toHaveBeenCalled();
    });

    it('takes the question down and types nothing when the agent that asked disconnects while it waits', async () => {
      const { state, approvals, open } = setup();
      open('shell', null, 'local_shell');
      const gone = new AbortController();
      const next = vi.fn();
      const pending = guardSecrets(
        { type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } },
        state,
        next,
        { agent: null, signal: gone.signal },
        reachedVault(state),
      );
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      gone.abort();
      expect(approvals.listPending()).toEqual([]);
      expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
      expect(next).not.toHaveBeenCalled();
    });

    it('types nothing when the agent disconnects right after the user answered Once', async () => {
      const { state, approvals, open } = setup();
      open('shell', null, 'local_shell');
      const gone = new AbortController();
      const next = vi.fn();
      const pending = guardSecrets(
        { type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } },
        state,
        next,
        { agent: null, signal: gone.signal },
        reachedVault(state),
      );
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      gone.abort();
      const res = await pending;
      expect(res).toMatchObject({ type: 'Error', payload: { code: 'CALLER_GONE' } });
      expect((res.payload as { message: string }).message).toMatch(/connection closed.*Nothing was typed/);
      expect(next).not.toHaveBeenCalled();
    });

    it('types nothing when the vault locked while the question was open', async () => {
      const { state, approvals, open } = setup();
      open('shell', null, 'local_shell');
      const next = vi.fn();
      const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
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
      const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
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

      const off = guardSecrets({ type, payload: { ...base, [field]: ref } }, state, next, { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      expect(await off).toMatchObject({ payload: { code: 'APPROVAL_DENIED' } });
      expect(next).not.toHaveBeenCalled();

      await guardSecrets({ type, payload: { ...base, [sessionField]: 'own', [field]: ref } }, state, next, { agent: null }, reachedVault(state));
      expect(typed(next)).toEqual([{ ...base, [sessionField]: 'own', [field]: web ? WEB_VALUE : VALUE }]);
    });

    it('terminal_send_keys asks off the asset and types on it', async () => {
      const { state, approvals, open } = setup();
      open('x', null, 'local_shell');
      open('own', ASSET);
      const data = Array.from(new TextEncoder().encode(`{{secret:${SECRET}}}\r`));
      const next = vi.fn(async () => successResponse({ ok: true }));
      const off = guardSecrets({ type: 'TerminalSendKeys', payload: { session_id: 'x', data } }, state, next, { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      await off;
      expect(next).not.toHaveBeenCalled();
      await guardSecrets({ type: 'TerminalSendKeys', payload: { session_id: 'own', data } }, state, next, { agent: null }, reachedVault(state));
      const sent = new TextDecoder().decode(Uint8Array.from(typed(next)[0].data as number[]));
      expect(sent).toBe(`${VALUE}\r`);
    });
  });

  describe('which vault a session belongs to', () => {
    const typeIntoS = async (s: ReturnType<typeof setup>) => {
      const next = vi.fn(async () => successResponse({ ok: true }));
      const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's', command: `{{secret:${SECRET}}}` } }, s.state, next, { agent: null }, reachedVault(s.state));
      await vi.waitFor(() => expect(next.mock.calls.length + s.approvals.listPending().length).toBe(1));
      const asked = s.approvals.listPending().length === 1;
      if (asked) s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      await pending;
      return asked ? 'asked' : 'typed';
    };

    it('types into a session of the asset opened from the same team vault', async () => {
      const s = setup();
      s.pinAll({ kind: 'team', vaultId: 'team-1' });
      s.state.teamVaultManager.getActiveVaultId = () => 'team-1';
      s.state.teamVaultManager.getActiveVaultName = () => 'Ops';
      s.open('s', ASSET, 'ssh', { kind: 'team', vaultId: 'team-1' });
      expect(await typeIntoS(s)).toBe('typed');
    });

    it('asks for the same entry id opened from another team vault', async () => {
      const s = setup();
      s.state.teamVaultManager.getActiveVaultId = () => 'team-1';
      s.state.teamVaultManager.getActiveVaultName = () => 'Ops';
      s.open('s', ASSET, 'ssh', { kind: 'team', vaultId: 'team-2' });
      expect(await typeIntoS(s)).toBe('asked');
    });

    it('asks when the session came from a personal vault and a team vault is open now', async () => {
      const s = setup();
      s.state.teamVaultManager.getActiveVaultId = () => 'team-1';
      s.state.teamVaultManager.getActiveVaultName = () => 'Ops';
      s.open('s', ASSET, 'ssh', { kind: 'personal', vaultId: 'lin-work' });
      expect(await typeIntoS(s)).toBe('asked');
    });

    it('types into a session of the asset after its personal vault file moved, which is still the same vault', async () => {
      const s = setup();
      s.open('s', ASSET, 'ssh', { kind: 'personal', vaultId: 'lin-work' });
      s.state.currentVaultPath = '/data/Moved/Work.conduit';
      expect(await typeIntoS(s)).toBe('typed');
    });

    it('asks when another personal vault is open now, even at the same file path', async () => {
      const s = setup();
      s.open('s', ASSET, 'ssh', { kind: 'personal', vaultId: 'lin-work' });
      s.state.openVaults.list = (kind?: string) => (kind === 'team' ? [] : [{ id: 'lin-home', vault: s.state.vault }]);
      expect(await typeIntoS(s)).toBe('asked');
    });

    it('asks while the personal vault is unlocked but not yet held as open', async () => {
      const s = setup();
      s.open('s', ASSET, 'ssh', { kind: 'personal', vaultId: 'lin-work' });
      s.state.openVaults.list = () => [];
      expect(await typeIntoS(s)).toBe('asked');
    });

    it('asks when the session was opened with no vault open', async () => {
      const s = setup();
      s.open('s', ASSET, 'ssh', null);
      expect(await typeIntoS(s)).toBe('asked');
    });

    it('asks when the asset the session came from has been deleted', async () => {
      const s = setup();
      s.open('s', '10000000-0000-4000-8000-0000000000ff');
      expect(await typeIntoS(s)).toBe('asked');
    });
  });

  describe('what the question and refusals say', () => {
    it('names a new connection without a port as its host alone', async () => {
      const { state, approvals } = setup();
      const pending = guardSecrets({ type: 'ConnectionOpen', payload: { connection_type: 'vnc', host: 'kiosk.lan', credential_id: LOGIN } }, state, vi.fn(), { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      expect(approvals.listPending()[0].detail).toMatchObject({ destination: { name: 'VNC kiosk.lan', address: 'kiosk.lan', connection_type: 'vnc' } });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      await pending;
    });

    it('treats an embedded owner that is empty or not text as no owner', async () => {
      for (const owner of ['', 42]) {
        const { state, approvals, open } = setup();
        const vault = state.getActiveVault();
        const meta = vault.getEntryMeta;
        vault.getEntryMeta = (id: string) => (id === SECRET ? { ...meta(id), config: { embedded: { owner_id: owner } } } : meta(id));
        open('shell', null, 'local_shell');
        const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } }, state, vi.fn(), { agent: null }, reachedVault(state));
        await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
        expect(approvals.listPending()[0].detail).toMatchObject({ secrets: [{ secret_kind: 'credential', owner_name: null }] });
        approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
        await pending;
      }
    });

    it('shows no owner when the asset a secret belonged to is gone', async () => {
      const { state, approvals, open } = setup();
      const vault = state.getActiveVault();
      const meta = vault.getEntryMeta;
      vault.getEntryMeta = (id: string) => {
        if (id === ASSET) throw new Error('deleted');
        return meta(id);
      };
      open('shell', null, 'local_shell');
      const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } }, state, vi.fn(), { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      expect(approvals.listPending()[0].detail).toMatchObject({ secrets: [{ secret_kind: 'secret', owner_name: null }] });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      await pending;
    });

    it('types nothing when the secret lost its value while the question was open', async () => {
      const { state, approvals, open } = setup();
      open('shell', null, 'local_shell');
      const next = vi.fn();
      const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      const vault = state.getActiveVault();
      const read = vault.getCredential;
      vault.getCredential = (id: string) => ({ ...read(id), password: null });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'SECRET_REF_ERROR' } });
      expect(next).not.toHaveBeenCalled();
    });

    it('fails a ref that cannot be typed before asking anything', async () => {
      const { state, approvals, open } = setup();
      open('shell', null, 'local_shell');
      const next = vi.fn();
      const res = await guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{cred:${LOGIN}.totp}}` } }, state, next, { agent: null }, reachedVault(state));
      expect(res).toMatchObject({ type: 'Error', payload: { code: 'SECRET_REF_ERROR' } });
      expect(approvals.listPending()).toEqual([]);
      expect(next).not.toHaveBeenCalled();
    });

    it('says nothing was typed when refusing an unknown session', async () => {
      const { state } = setup();
      const res = await guardSecrets({ type: 'RdpType', payload: { connection_id: 'nope', text: `{{secret:${SECRET}}}` } }, state, vi.fn(), { agent: null }, reachedVault(state));
      expect((res.payload as { message: string }).message).toMatch(/open session.*Nothing was typed/);
    });

    it('says nothing was typed when refusing after Once', async () => {
      const { state, approvals, open, sessions } = setup();
      const ask = async (change: () => void) => {
        open('shell', null, 'local_shell');
        const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } }, state, vi.fn(), { agent: null }, reachedVault(state));
        await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
        change();
        approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
        return ((await pending).payload as { message: string }).message;
      };
      expect(await ask(() => sessions.delete('shell'))).toMatch(/changed while waiting.*Nothing was typed/);
      expect(await ask(() => { state.currentVaultPath = '/data/Home.conduit'; })).toMatch(/vault locked or changed.*Nothing was typed/);
    });

    it('fails clearly when no vault is open to name the question, and asks nothing', async () => {
      const { state, approvals, open } = setup();
      state.vault.isUnlocked = () => false;
      open('shell', null, 'local_shell');
      const res = await guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'shell', command: `{{secret:${SECRET}}}` } }, state, vi.fn(), { agent: null }, reachedVault(state));
      expect(res).toMatchObject({ type: 'Error', payload: { code: 'VAULT_LOCKED' } });
      expect((res.payload as { message: string }).message).toMatch(/unlock Conduit/);
      expect(approvals.listPending()).toEqual([]);
    });

    it('tells the agent to unlock when the vault is locked', async () => {
      const { state } = setup();
      state.getActiveVault().isUnlocked = () => false;
      const res = await guardSecrets({ type: 'TerminalExecute', payload: { session_id: 'x', command: `{{secret:${SECRET}}}` } }, state, vi.fn(), { agent: null }, reachedVault(state));
      expect((res.payload as { message: string }).message).toMatch(/unlock Conduit/);
    });
  });

  describe('requests the rule leaves alone', () => {
    it('passes a field that is not text through untouched, even when it looks like a ref', async () => {
      const { state, approvals } = setup();
      const next = vi.fn(async () => successResponse({ ok: true }));
      const payload = { session_id: 'x', command: [`{{secret:${SECRET}}}`] };
      await guardSecrets({ type: 'TerminalExecute', payload }, state, next, { agent: null }, reachedVault(state));
      expect(typed(next)).toEqual([payload]);
      expect(approvals.listPending()).toEqual([]);
    });

    it('leaves keystrokes that are not valid UTF-8 as they are, refs included', async () => {
      const { state, approvals, open } = setup();
      open('own', ASSET);
      const next = vi.fn(async () => successResponse({ ok: true }));
      const data = [0xff, ...new TextEncoder().encode(`{{secret:${SECRET}}}`)];
      await guardSecrets({ type: 'TerminalSendKeys', payload: { session_id: 'own', data } }, state, next, { agent: null }, reachedVault(state));
      expect(typed(next)).toEqual([{ session_id: 'own', data }]);
      expect(approvals.listPending()).toEqual([]);
    });

    it.each(['TerminalExecute', 'TerminalSendKeys', 'TerminalReadScreen', 'TerminalReadBuffer', 'CommandExecute', 'WebSessionReadContent', 'WebSessionGetElements', 'WebSessionExecuteJs', 'WebSessionGetTitle', 'WebSessionGetUrl'])(
      '%s output has vault values swapped for refs',
      async (type) => {
        const { state } = setup();
        const res = await guardSecrets({ type, payload: { session_id: 'x' } }, state, async () => successResponse({ content: `pw=${VALUE}` }), { agent: null }, reachedVault(state));
        expect(JSON.stringify(res)).not.toContain(VALUE);
        expect(JSON.stringify(res)).toContain(SECRET);
      },
    );

    it('passes a page script whose code is not text on', async () => {
      const { state } = setup();
      const next = vi.fn(async () => successResponse({ result: null }));
      await guardSecrets({ type: 'WebSessionExecuteJs', payload: { session_id: 'w', code: [`{{secret:${SECRET}}}`] } }, state, next, { agent: null }, reachedVault(state));
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('names a new connection with no type or host plainly', async () => {
      const { state, approvals } = setup();
      const pending = guardSecrets({ type: 'ConnectionOpen', payload: { credential_id: LOGIN } }, state, vi.fn(), { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      expect(approvals.listPending()[0].detail).toMatchObject({ destination: { name: 'UNKNOWN ', address: '', connection_type: 'unknown' } });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      await pending;
    });

    it('passes a page script with no payload on', async () => {
      const { state } = setup();
      const next = vi.fn(async () => successResponse({ result: null }));
      await guardSecrets({ type: 'WebSessionExecuteJs' }, state, next, { agent: null }, reachedVault(state));
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('points the agent at the typing tools when a page script holds a ref', async () => {
      const { state } = setup();
      const res = await guardSecrets({ type: 'WebSessionExecuteJs', payload: { session_id: 'w', code: `'{{secret:${SECRET}}}'` } }, state, vi.fn(), { agent: null }, reachedVault(state));
      expect((res.payload as { message: string }).message).toMatch(/website_fill_input/);
    });

    it('scrubs a typed value that an error message quotes back', async () => {
      const { state, open } = setup();
      open('s-own', ASSET);
      const next = vi.fn(async () => ({ type: 'Error' as const, payload: { code: 'RDP_ERROR', message: `could not type ${VALUE}` } }));
      const res = await guardSecrets({ type: 'RdpType', payload: { connection_id: 's-own', text: `{{secret:${SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      expect(JSON.stringify(res)).not.toContain(VALUE);
    });
  });
});
