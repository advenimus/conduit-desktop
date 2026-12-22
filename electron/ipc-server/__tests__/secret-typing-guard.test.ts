// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSecretScrubber, guardSecrets } from '../secret-guard.js';
import { ApprovalQueue } from '../../services/approval-queue.js';
import { SessionRegistry, externalAgent, type SessionRecord, type SessionVault } from '../../services/session-record.js';
import { successResponse } from '../ipc-response.js';
import { reachedVault } from './reached-vault-fake.js';
import { DestinationPins, memoryPinStorage } from '../../services/secrets/destination-pin.js';
import { holdsAnyValue } from '../../services/secrets/secret-variants.js';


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
    contentStamp: () => null,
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
  /** What agents did to each web session's page; a new page starts with none. */
  type Mark = { page: number; scripted: boolean; secretTyped: boolean; given: boolean; asKeys: boolean; typed: string[]; carried: string[] };
  const marks = new Map<string, Mark>();
  /** Sessions where another tab, not the one in front, holds a secret typed into its page. */
  const otherTabs = new Set<string>();
  /** Sessions whose page no longer holds the values filled into it, with no new page loaded (a single-page app signed in). */
  const valuesGone = new Set<string>();
  /** The sessions each agent request was checked for before anything about it was decided. */
  const checkedBefore: (string | null)[] = [];
  /** The sessions agent input that could change page text was handed to, in order. */
  const editsSent: string[] = [];
  const markOf = (id: string) => {
    if (!pages.has(id)) throw new Error('not a web session');
    if (!marks.has(id)) marks.set(id, { page: 0, scripted: false, secretTyped: false, given: false, asKeys: false, typed: [], carried: [] });
    return marks.get(id)!;
  };
  /** The page loads another document: nothing of the last one is left but the values it carries one page on. */
  const navigate = (id: string, url: string) => {
    const before = markOf(id);
    pages.set(id, url);
    marks.set(id, { page: before.page + 1, scripted: false, secretTyped: false, given: false, asKeys: false, typed: [], carried: before.secretTyped ? before.typed : [] });
  };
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
      agentPage: (id: string) => {
        const m = markOf(id);
        const secretInAddress = holdsAnyValue(pages.get(id)!, m.carried);
        const heldAnywhere = otherTabs.size > 0 || [...marks.values()].some((o) => o.secretTyped || o.carried.length > 0);
        return { key: `${id}#${m.page}`, checkable: true, scripted: m.scripted, secretTyped: m.secretTyped, secretGiven: m.given, secretInAddress, anyPageHoldsSecret: heldAnywhere };
      },
      markAgentPage: (id: string, mark: 'scripted' | 'secret', values: readonly string[] = [], how: 'fill' | 'keys' = 'keys') => {
        const m = markOf(id);
        if (mark === 'scripted') m.scripted = true;
        else {
          m.secretTyped = true;
          m.given = true;
          m.asKeys ||= how === 'keys';
          m.typed.push(...values);
        }
      },
      /** Input that could change text ends any early end of the session's mark, as page-secret.ts does. */
      agentEditsText: (id: string) => {
        editsSent.push(id);
        const m = marks.get(id);
        if (m?.secretTyped) m.asKeys = true;
        return () => undefined;
      },
      beforeAgentRequest: async (id: string | null) => {
        checkedBefore.push(id);
        for (const [session, m] of marks) {
          if (!valuesGone.has(session) || m.asKeys) continue;
          m.secretTyped = false;
          m.typed = [];
        }
      },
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
  return { state, approvals, open, pages, frames, marks, navigate, sessions, vault, pins, pinAll, otherTabs, valuesGone, checkedBefore, editsSent };
}

const handedOn = (next: ReturnType<typeof vi.fn>) => next.mock.calls.map((c) => (c[0] as { payload: Record<string, unknown> }).payload);
/** What is typed, without the text the screen shows for it. */
const typed = (next: ReturnType<typeof vi.fn>) => handedOn(next).map(({ shown_command: _shown, ...payload }) => payload);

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

  it("asks before putting a secret into a command line of its own asset, since the command's output can show it", async () => {
    const { state, approvals, open } = setup();
    open('s-own', ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-own', command: `printf %s '{{secret:${SECRET}|root}}' | base64` } }, state, next, { agent: null }, reachedVault(state));
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    expect(approvals.listPending()[0]).toMatchObject({
      kind: 'always_ask',
      detail: { type: 'type_secret', reason: 'command', secrets: [{ target_id: SECRET, part: 'value' }], destination: { name: 's-own name' } },
    });
    expect(next).not.toHaveBeenCalled();
    approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
    expect(await pending).toMatchObject({ type: 'Success' });
    expect(typed(next)).toEqual([{ session_id: 's-own', command: `printf %s '${VALUE}' | base64` }]);
  });

  it('hands on the text of the agent for the screen, with the ref in it, and takes no such text from the caller', async () => {
    const { state, open } = setup();
    open('s-db', OTHER_ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    const command = `su {{cred:${LOGIN}.username}}`;
    for (const payload of [{ command, shown_command: 'uptime' }, { command: 'reboot', shown_command: 'uptime' }]) {
      await guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-db', ...payload } }, state, next, { agent: null }, reachedVault(state));
    }
    expect(handedOn(next)).toEqual([
      { session_id: 's-db', command: 'su svc-user', shown_command: command },
      { session_id: 's-db', command: 'reboot' },
    ]);
  });

  it('types the username an asset signs in with without asking, and asks for its password', async () => {
    const { state, approvals, open } = setup();
    open('s-db', OTHER_ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    await guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-db', command: `su {{cred:${LOGIN}.username}}` } }, state, next, { agent: null }, reachedVault(state));
    expect(typed(next)).toEqual([{ session_id: 's-db', command: 'su svc-user' }]);
    expect(approvals.listPending()).toEqual([]);

    const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-db', command: `{{cred:${LOGIN}.username}} {{cred:${LOGIN}}}` } }, state, next, { agent: null }, reachedVault(state));
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    expect(approvals.listPending()[0].detail).toMatchObject({ reason: 'command', secrets: [{ target_id: LOGIN, part: 'password' }] });
    approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    await pending;
    expect(typed(next)).toHaveLength(1);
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

  it('asks only about the refs that need asking, and says nothing of its own asset when one is off it', async () => {
    const { state, approvals, open } = setup();
    open('s-db', OTHER_ASSET);
    const next = vi.fn(async () => successResponse({ ok: true }));
    const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-db', command: `{{cred:${LOGIN}.username}} {{secret:${SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    const detail = approvals.listPending()[0].detail as { secrets: readonly unknown[]; reason?: unknown };
    expect(detail).toMatchObject({ secrets: [{ target_id: SECRET, secret_kind: 'secret', owner_name: 'web-01', part: 'value' }] });
    expect(detail.secrets).toHaveLength(1);
    expect(detail.reason).toBeUndefined();
    approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
    await pending;
    expect(typed(next)).toEqual([{ session_id: 's-db', command: `svc-user ${VALUE}` }]);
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
    it('fills a password field of a page on the site saved on the asset without asking', async () => {
      const { state, approvals, open, pages } = setup();
      open('w', WEB_ASSET, 'web');
      pages.set('w', 'https://portal.example.com/login?next=/');
      const next = vi.fn(async () => successResponse({ ok: true }));
      await guardSecrets({ type: 'WebSessionFillInput', payload: { session_id: 'w', selector: '#pw', value: `{{secret:${WEB_SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      expect(typed(next)).toEqual([{ session_id: 'w', selector: '#pw', value: WEB_VALUE, password_field_only: true }]);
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
    /**
     * A command line always asks, so what the question says tells the cases apart: a secret that
     * reaches its own asset asks because the command shows it; one that does not, as off its asset.
     */
    const typeInto = async (s: ReturnType<typeof setup>, sessionId: string, command: string) => {
      const next = vi.fn(async () => successResponse({ ok: true }));
      const pending = guardSecrets({ type: 'TerminalExecute', payload: { session_id: sessionId, command } }, s.state, next, { agent: null }, reachedVault(s.state));
      await vi.waitFor(() => expect(next.mock.calls.length + s.approvals.listPending().length).toBe(1));
      const question = s.approvals.listPending()[0];
      if (question) s.approvals.answer(question.request_id, { choice: 'deny', note: null });
      await pending;
      if (!question) return 'typed';
      return (question.detail as { reason?: string }).reason === 'command' ? 'its own asset' : 'off its asset';
    };

    it('asks for a secret of its own asset as off it when this device holds no pin, and Once pins it', async () => {
      const s = setup({ pinned: false });
      s.open('s-own', ASSET);
      const next = vi.fn(async () => successResponse({ ok: true }));
      const first = guardSecrets({ type: 'TerminalExecute', payload: { session_id: 's-own', command: `{{secret:${SECRET}}}` } }, s.state, next, { agent: null }, reachedVault(s.state));
      await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
      s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'once' });
      await first;
      expect(typed(next)).toEqual([{ session_id: 's-own', command: VALUE }]);
      expect(await typeInto(s, 's-own', `{{secret:${SECRET}}}`)).toBe('its own asset');
    });

    it('does not pin when the user denies', async () => {
      const s = setup({ pinned: false });
      s.open('s-own', ASSET);
      expect(await typeInto(s, 's-own', `{{secret:${SECRET}}}`)).toBe('off its asset');
      expect(await typeInto(s, 's-own', `{{secret:${SECRET}}}`)).toBe('off its asset');
    });

    it("asks once the asset's address changed after it was pinned", async () => {
      const s = setup();
      s.open('s-own', ASSET);
      s.vault.rows[ASSET].host = '203.0.113.9';
      expect(await typeInto(s, 's-own', `{{secret:${SECRET}}}`)).toBe('off its asset');
    });

    it('asks once the credential an asset signs in with was changed after it was pinned', async () => {
      const s = setup();
      s.vault.rows[HIGH] = { name: 'domain admin', entry_type: 'credential', host: null, password: 'domain-admin-value', config: {} };
      s.open('s-db', OTHER_ASSET);
      s.vault.logins[OTHER_ASSET] = HIGH;
      expect(await typeInto(s, 's-db', `{{cred:${HIGH}}}`)).toBe('off its asset');
    });

    it("asks once a secret's owner was pointed at another asset after it was pinned", async () => {
      const s = setup();
      s.open('s-db', OTHER_ASSET);
      s.vault.rows[SECRET].config = { embedded: { owner_id: OTHER_ASSET, label: 'root' } };
      expect(await typeInto(s, 's-db', `{{secret:${SECRET}}}`)).toBe('off its asset');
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
      expect(await typeInto(s, 's', `{{secret:${SECRET}}}`)).toBe('off its asset');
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

    it('types a username into a focused frame on the site without asking, and asks for a secret it cannot check is hidden', async () => {
      const { state, approvals, open, pages, frames } = setup();
      open('w', WEB_ASSET, 'web');
      pages.set('w', 'https://portal.example.com/login');
      frames.set('w', 'https://portal.example.com');
      const next = vi.fn(async () => successResponse({ ok: true }));
      await guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{cred:${WEB_SECRET}.username}}` } }, state, next, { agent: null }, reachedVault(state));
      expect(typed(next)).toEqual([{ session_id: 'w', text: 'svc-user' }]);
      expect(approvals.listPending()).toEqual([]);

      const pending = guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      expect(approvals.listPending()[0].detail).toMatchObject({ reason: 'field' });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      await pending;
      expect(typed(next)).toHaveLength(1);
    });

    it('fills a field by the top page, which is where filling runs, whatever frame has focus', async () => {
      const { state, approvals, open, pages, frames } = setup();
      open('w', WEB_ASSET, 'web');
      pages.set('w', 'https://portal.example.com/login');
      frames.set('w', 'https://widget.example.net');
      const next = vi.fn(async () => successResponse({ ok: true }));
      await guardSecrets({ type: 'WebSessionFillInput', payload: { session_id: 'w', selector: '#pw', value: `{{secret:${WEB_SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      expect(typed(next)).toEqual([{ session_id: 'w', selector: '#pw', value: WEB_VALUE, password_field_only: true }]);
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

    /** How each tool's destination shows a secret on its own asset; null: a password field, typed with no question. */
    const SHOWN: Record<string, string | null> = {
      TerminalExecute: 'command',
      RdpType: 'screen',
      VncType: 'screen',
      WebSessionType: 'field',
      WebSessionFillInput: null,
    };

    it.each(textRequests)('%s asks off the asset, and on it asks unless the text lands in a password field', async (_tool, type, base, field) => {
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

      const own = guardSecrets({ type, payload: { ...base, [sessionField]: 'own', [field]: ref } }, state, next, { agent: null }, reachedVault(state));
      const value = web ? WEB_VALUE : VALUE;
      if (SHOWN[type] === null) {
        await own;
        expect(typed(next)).toEqual([{ ...base, [sessionField]: 'own', [field]: value, password_field_only: true }]);
        return;
      }
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      expect(approvals.listPending()[0].detail).toMatchObject({ type: 'type_secret', reason: SHOWN[type] });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      await own;
      expect(typed(next)).toEqual([{ ...base, [sessionField]: 'own', [field]: value }]);
    });

    it('terminal_send_keys asks off the asset, and on it too: Conduit cannot tell if the terminal hides what is typed', async () => {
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
      const own = guardSecrets({ type: 'TerminalSendKeys', payload: { session_id: 'own', data } }, state, next, { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      expect(approvals.listPending()[0].detail).toMatchObject({ type: 'type_secret', reason: 'terminal' });
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      await own;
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
      const question = s.approvals.listPending()[0];
      if (asked) s.approvals.answer(question.request_id, { choice: 'deny', note: null });
      await pending;
      if (!asked) return 'typed';
      return (question.detail as { reason?: string }).reason === 'command' ? 'its own asset' : 'off its asset';
    };

    it('counts a session of the asset opened from the same team vault as its own asset', async () => {
      const s = setup();
      s.pinAll({ kind: 'team', vaultId: 'team-1' });
      s.state.teamVaultManager.getActiveVaultId = () => 'team-1';
      s.state.teamVaultManager.getActiveVaultName = () => 'Ops';
      s.open('s', ASSET, 'ssh', { kind: 'team', vaultId: 'team-1' });
      expect(await typeIntoS(s)).toBe('its own asset');
    });

    it('asks for the same entry id opened from another team vault', async () => {
      const s = setup();
      s.state.teamVaultManager.getActiveVaultId = () => 'team-1';
      s.state.teamVaultManager.getActiveVaultName = () => 'Ops';
      s.open('s', ASSET, 'ssh', { kind: 'team', vaultId: 'team-2' });
      expect(await typeIntoS(s)).toBe('off its asset');
    });

    it('asks when the session came from a personal vault and a team vault is open now', async () => {
      const s = setup();
      s.state.teamVaultManager.getActiveVaultId = () => 'team-1';
      s.state.teamVaultManager.getActiveVaultName = () => 'Ops';
      s.open('s', ASSET, 'ssh', { kind: 'personal', vaultId: 'lin-work' });
      expect(await typeIntoS(s)).toBe('off its asset');
    });

    it('counts a session of the asset as its own after its personal vault file moved, which is still the same vault', async () => {
      const s = setup();
      s.open('s', ASSET, 'ssh', { kind: 'personal', vaultId: 'lin-work' });
      s.state.currentVaultPath = '/data/Moved/Work.conduit';
      expect(await typeIntoS(s)).toBe('its own asset');
    });

    it('asks when another personal vault is open now, even at the same file path', async () => {
      const s = setup();
      s.open('s', ASSET, 'ssh', { kind: 'personal', vaultId: 'lin-work' });
      s.state.openVaults.list = (kind?: string) => (kind === 'team' ? [] : [{ id: 'lin-home', vault: s.state.vault }]);
      expect(await typeIntoS(s)).toBe('off its asset');
    });

    it('asks while the personal vault is unlocked but not yet held as open', async () => {
      const s = setup();
      s.open('s', ASSET, 'ssh', { kind: 'personal', vaultId: 'lin-work' });
      s.state.openVaults.list = () => [];
      expect(await typeIntoS(s)).toBe('off its asset');
    });

    it('asks when the session was opened with no vault open', async () => {
      const s = setup();
      s.open('s', ASSET, 'ssh', null);
      expect(await typeIntoS(s)).toBe('off its asset');
    });

    it('asks when the asset the session came from has been deleted', async () => {
      const s = setup();
      s.open('s', '10000000-0000-4000-8000-0000000000ff');
      expect(await typeIntoS(s)).toBe('off its asset');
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
        const { state, pages } = setup();
        pages.set('x', 'https://portal.example.com/');
        const res = await guardSecrets({ type, payload: { session_id: 'x' } }, state, async () => successResponse({ content: `pw=${VALUE}` }), { agent: null }, reachedVault(state));
        expect(JSON.stringify(res)).not.toContain(VALUE);
        expect(JSON.stringify(res)).toContain(SECRET);
      },
    );

    it('passes a page script whose code is not text on', async () => {
      const { state, pages } = setup();
      pages.set('w', 'https://portal.example.com/');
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
      const { state, approvals, open } = setup();
      open('s-own', ASSET);
      const next = vi.fn(async () => ({ type: 'Error' as const, payload: { code: 'RDP_ERROR', message: `could not type ${VALUE}` } }));
      const pending = guardSecrets({ type: 'RdpType', payload: { connection_id: 's-own', text: `{{secret:${SECRET}}}` } }, state, next, { agent: null }, reachedVault(state));
      await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      const res = await pending;
      expect(next).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(res)).not.toContain(VALUE);
    });
  });
});

describe('a page a secret was typed into', () => {
  const FILL = (value: string) => ({ type: 'WebSessionFillInput', payload: { session_id: 'w', selector: '#pw', value } });
  const READS: Array<[string, Record<string, unknown>]> = [
    ['WebSessionExecuteJs', { session_id: 'w', code: "btoa(document.querySelector('input[type=password]').value)" }],
    ['WebSessionScreenshot', { session_id: 'w' }],
    ['WebSessionReadContent', { session_id: 'w', format: 'html' }],
  ];

  function onLoginPage() {
    const s = setup();
    s.open('w', WEB_ASSET, 'web');
    s.pages.set('w', 'https://portal.example.com/login');
    return s;
  }

  async function fillUnasked(s: ReturnType<typeof setup>) {
    const next = vi.fn(async () => successResponse({ success: true, filled: true }));
    await guardSecrets(FILL(`{{secret:${WEB_SECRET}}}`), s.state, next, { agent: null }, reachedVault(s.state));
    expect(s.approvals.listPending()).toEqual([]);
  }

  it.each(READS)('%s on it asks, says why, and Deny reads nothing', async (type, payload) => {
    const s = onLoginPage();
    await fillUnasked(s);
    const next = vi.fn(async () => successResponse({ result: WEB_VALUE }));
    const pending = guardSecrets({ type, payload }, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    expect(s.approvals.listPending()[0]).toMatchObject({
      kind: 'always_ask',
      choices: ['once', 'deny'],
      detail: { type: 'tool_call', tool_class: 'always-ask', target: 'w name', reason: type === 'WebSessionExecuteJs' ? 'page_given_secret' : 'page_has_secret' },
    });
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    const res = await pending;
    expect(res).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
    expect(next).not.toHaveBeenCalled();
  });

  it('tells the caller it waits for the user before it asks, so the call is not timed out', async () => {
    const s = onLoginPage();
    await fillUnasked(s);
    const waiting = vi.fn();
    const next = vi.fn(async () => successResponse({ image: '' }));
    const pending = guardSecrets({ type: 'WebSessionScreenshot', payload: { session_id: 'w' } }, s.state, next, { agent: null, waiting }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    expect(waiting).toHaveBeenCalledTimes(1);
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    await pending;

    const typing = guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, s.state, next, { agent: null, waiting }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    expect(waiting).toHaveBeenCalledTimes(2);
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    await typing;
  });

  it('shows the script in the question, and Once runs it on that page', async () => {
    const s = onLoginPage();
    await fillUnasked(s);
    const [, payload] = READS[0];
    const next = vi.fn(async () => successResponse({ result: 'ok' }));
    const pending = guardSecrets({ type: 'WebSessionExecuteJs', payload }, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    expect(s.approvals.listPending()[0].detail).toMatchObject({ tool: 'website_execute_js', summary: payload.code });
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'once' });
    expect(await pending).toMatchObject({ type: 'Success' });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('reads nothing when the page changed while the question was open', async () => {
    const s = onLoginPage();
    await fillUnasked(s);
    const next = vi.fn();
    const pending = guardSecrets({ type: 'WebSessionScreenshot', payload: { session_id: 'w' } }, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    s.navigate('w', 'https://portal.example.com/home');
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'once' });
    expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'DESTINATION_CHANGED' } });
    expect(next).not.toHaveBeenCalled();
  });

  it('is read with no question once the tab loads another page', async () => {
    const s = onLoginPage();
    await fillUnasked(s);
    s.navigate('w', 'https://portal.example.com/home');
    const next = vi.fn(async () => successResponse({ image: '' }));
    await guardSecrets({ type: 'WebSessionScreenshot', payload: { session_id: 'w' } }, s.state, next, { agent: null }, reachedVault(s.state));
    expect(next).toHaveBeenCalledTimes(1);
    expect(s.approvals.listPending()).toEqual([]);
  });

  it.each(READS.filter(([type]) => type !== 'WebSessionExecuteJs'))('%s runs with no question once the filled value is gone, though no new page loaded (a single-page app signed in)', async (type, payload) => {
    const s = onLoginPage();
    await fillUnasked(s);
    s.valuesGone.add('w');
    const next = vi.fn(async () => successResponse({ result: 'dashboard' }));
    await guardSecrets({ type, payload }, s.state, next, { agent: null }, reachedVault(s.state));
    expect(next).toHaveBeenCalledTimes(1);
    expect(s.approvals.listPending()).toEqual([]);
    expect(s.checkedBefore.at(-1)).toBe('w');
  });

  it('still asks before a page script once the filled value is gone with no new page, saying the page was given a secret a script could still read, until a new page loads', async () => {
    const s = onLoginPage();
    await fillUnasked(s);
    s.valuesGone.add('w');
    const shot = vi.fn(async () => successResponse({ image: '' }));
    await guardSecrets({ type: 'WebSessionScreenshot', payload: { session_id: 'w' } }, s.state, shot, { agent: null }, reachedVault(s.state));
    expect(shot).toHaveBeenCalledTimes(1);

    const next = vi.fn(async () => successResponse({ result: 'h u n t e r 2' }));
    const pending = guardSecrets({ type: 'WebSessionExecuteJs', payload: READS[0][1] }, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    expect(s.approvals.listPending()[0].detail).toMatchObject({ reason: 'page_given_secret' });
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED', message: expect.stringContaining('Nothing was run.') } });
    expect(next).not.toHaveBeenCalled();

    s.navigate('w', 'https://portal.example.com/home');
    await guardSecrets({ type: 'WebSessionExecuteJs', payload: READS[0][1] }, s.state, next, { agent: null }, reachedVault(s.state));
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('still asks after a value typed as keys, which Conduit cannot find again in the page', async () => {
    const s = onLoginPage();
    const type = vi.fn(async () => successResponse({ success: true }));
    const typing = guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, s.state, type, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'once' });
    await typing;
    s.valuesGone.add('w');
    const next = vi.fn(async () => successResponse({ image: '' }));
    const pending = guardSecrets({ type: 'WebSessionScreenshot', payload: { session_id: 'w' } }, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
    expect(next).not.toHaveBeenCalled();
  });

  it('keeps asking after keys that edit the filled field, even when the exact value is gone (fill, Home, ArrowRight, a character, then a page script)', async () => {
    const s = onLoginPage();
    await fillUnasked(s);
    const input = vi.fn(async () => successResponse({ success: true }));
    for (const [type, payload] of [
      ['WebSessionSendKey', { key: 'Home' }],
      ['WebSessionSendKey', { key: 'ArrowRight' }],
      ['WebSessionType', { text: 'Z' }],
    ] as const) {
      await guardSecrets({ type, payload: { session_id: 'w', ...payload } }, s.state, input, { agent: null }, reachedVault(s.state));
    }
    expect(input).toHaveBeenCalledTimes(3);
    expect(s.editsSent).toEqual(['w', 'w', 'w', 'w']);
    s.valuesGone.add('w');
    const next = vi.fn(async () => successResponse({ result: 'hZunter2' }));
    const pending = guardSecrets({ type: 'WebSessionExecuteJs', payload: READS[0][1] }, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
    expect(next).not.toHaveBeenCalled();
  });

  it('lets a plain click and Enter through without ending the early end of the mark, so "fill, then Sign in" reads unasked once the form is gone', async () => {
    const s = onLoginPage();
    await fillUnasked(s);
    const fillsOwn = [...s.editsSent];
    const input = vi.fn(async () => successResponse({ success: true }));
    await guardSecrets({ type: 'WebSessionClick', payload: { session_id: 'w', x: 5, y: 5 } }, s.state, input, { agent: null }, reachedVault(s.state));
    await guardSecrets({ type: 'WebSessionSendKey', payload: { session_id: 'w', key: 'Enter' } }, s.state, input, { agent: null }, reachedVault(s.state));
    await guardSecrets({ type: 'WebSessionClickElement', payload: { session_id: 'w', selector: '#sign-in' } }, s.state, input, { agent: null }, reachedVault(s.state));
    expect(s.editsSent).toEqual(fillsOwn);
    s.valuesGone.add('w');
    const next = vi.fn(async () => successResponse({ content: 'dashboard' }));
    await guardSecrets({ type: 'WebSessionReadContent', payload: { session_id: 'w', format: 'text' } }, s.state, next, { agent: null }, reachedVault(s.state));
    expect(next).toHaveBeenCalledTimes(1);
    expect(s.approvals.listPending()).toEqual([]);
  });

  it('runs no page script it could not note on the page, so its site is on file before it runs', async () => {
    const s = onLoginPage();
    s.state.webManager.markAgentPage = () => {
      throw new Error('disk full');
    };
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const next = vi.fn(async () => successResponse({ result: 1 }));
    const res = await guardSecrets({ type: 'WebSessionExecuteJs', payload: { session_id: 'w', code: '1' } }, s.state, next, { agent: null }, reachedVault(s.state));
    expect(res).toMatchObject({ type: 'Error', payload: { code: 'WEB_ERROR' } });
    expect(next).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('marks the edits of a later fill into the page before that fill marks its own value', async () => {
    const s = onLoginPage();
    const order: string[] = [];
    const markAgentPage = s.state.webManager.markAgentPage;
    s.state.webManager.markAgentPage = (...args) => {
      order.push('mark');
      markAgentPage(...args);
    };
    const agentEditsText = s.state.webManager.agentEditsText;
    s.state.webManager.agentEditsText = (id: string) => {
      order.push('edits');
      return agentEditsText(id);
    };
    await fillUnasked(s);
    expect(order).toEqual(['edits', 'mark']);
    expect(s.marks.get('w')).toMatchObject({ secretTyped: true, asKeys: false });
  });

  it('leaves reads that show no field values alone: the page title, its address, its elements', async () => {
    const s = onLoginPage();
    await fillUnasked(s);
    const next = vi.fn(async () => successResponse({}));
    for (const type of ['WebSessionGetTitle', 'WebSessionGetUrl', 'WebSessionGetElements']) {
      await guardSecrets({ type, payload: { session_id: 'w' } }, s.state, next, { agent: null }, reachedVault(s.state));
    }
    expect(next).toHaveBeenCalledTimes(3);
    expect(s.approvals.listPending()).toEqual([]);
  });

  it('is marked before the fill is sent, so no read can come in between', async () => {
    const s = onLoginPage();
    const seen: boolean[] = [];
    const next = vi.fn(async () => {
      seen.push(s.state.webManager.agentPage('w')!.secretTyped);
      return successResponse({ success: true, filled: true });
    });
    await guardSecrets(FILL(`{{secret:${WEB_SECRET}}}`), s.state, next, { agent: null }, reachedVault(s.state));
    expect(seen).toEqual([true]);
  });

  it('is not marked by a username, which agents may read', async () => {
    const s = onLoginPage();
    const next = vi.fn(async () => successResponse({ success: true, filled: true }));
    await guardSecrets(FILL(`{{cred:${WEB_SECRET}.username}}`), s.state, next, { agent: null }, reachedVault(s.state));
    expect(typed(next)).toEqual([{ session_id: 'w', selector: '#pw', value: 'svc-user' }]);
    expect(s.state.webManager.agentPage('w')!.secretTyped).toBe(false);
  });
});

describe('typing a secret into a page field', () => {
  function onLoginPage() {
    const s = setup();
    s.open('w', WEB_ASSET, 'web');
    s.pages.set('w', 'https://portal.example.com/login');
    return s;
  }
  const fill = { type: 'WebSessionFillInput', payload: { session_id: 'w', selector: '#user', value: `{{secret:${WEB_SECRET}}}` } };

  it('asks, saying the field is not a password field, when the fill finds another kind of field, and Once fills it', async () => {
    const s = onLoginPage();
    const next = vi.fn(async (req: { payload?: Record<string, unknown> }) => (req.payload?.password_field_only
      ? { type: 'Error' as const, payload: { code: 'NOT_PASSWORD_FIELD', message: 'The field is not a password field. Nothing was typed.' } }
      : successResponse({ success: true, filled: true })));
    const pending = guardSecrets(fill, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    expect(s.approvals.listPending()[0].detail).toMatchObject({ type: 'type_secret', reason: 'field', secrets: [{ target_id: WEB_SECRET }] });
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'once' });
    expect(await pending).toMatchObject({ type: 'Success' });
    expect(typed(next)).toEqual([
      { session_id: 'w', selector: '#user', value: WEB_VALUE, password_field_only: true },
      { session_id: 'w', selector: '#user', value: WEB_VALUE },
    ]);
  });

  it('asks on a page the agent ran a script in, which could pass on what is typed', async () => {
    const s = onLoginPage();
    const run = vi.fn(async () => successResponse({ result: null }));
    await guardSecrets({ type: 'WebSessionExecuteJs', payload: { session_id: 'w', code: "document.addEventListener('input', () => {})" } }, s.state, run, { agent: null }, reachedVault(s.state));
    expect(run).toHaveBeenCalledTimes(1);
    const next = vi.fn(async () => successResponse({ success: true, filled: true }));
    const pending = guardSecrets(fill, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    expect(s.approvals.listPending()[0].detail).toMatchObject({ type: 'type_secret', reason: 'page_script' });
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    await pending;
    expect(next).not.toHaveBeenCalled();

    s.navigate('w', 'https://portal.example.com/login');
    await guardSecrets(fill, s.state, next, { agent: null }, reachedVault(s.state));
    expect(typed(next)).toEqual([{ session_id: 'w', selector: '#user', value: WEB_VALUE, password_field_only: true }]);
  });

  it.each([
    ['a field', false],
    ['the script, which could move the focus while the question waits', true],
  ])('names as the reason for text typed where the focus is: %s', async (_what, scripted) => {
    const s = onLoginPage();
    if (scripted) await guardSecrets({ type: 'WebSessionExecuteJs', payload: { session_id: 'w', code: 'setTimeout(() => comment.focus(), 20)' } }, s.state, async () => successResponse({ result: null }), { agent: null }, reachedVault(s.state));
    const next = vi.fn(async () => successResponse({ success: true }));
    const pending = guardSecrets({ type: 'WebSessionType', payload: { session_id: 'w', text: `{{secret:${WEB_SECRET}}}` } }, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    expect(s.approvals.listPending()[0].detail).toMatchObject({ type: 'type_secret', reason: scripted ? 'page_script' : 'field' });
    s.approvals.denyAll(null);
    await pending;
    expect(next).not.toHaveBeenCalled();
  });

  it('asks where Conduit cannot tell one page from the next (WebView2)', async () => {
    const s = onLoginPage();
    (s.state.webManager as { agentPage: (id: string) => unknown }).agentPage = () => ({ key: 'w#wv2', checkable: false, scripted: false, secretTyped: false, secretInAddress: false, anyPageHoldsSecret: false });
    const next = vi.fn(async () => successResponse({ success: true, filled: true }));
    const pending = guardSecrets(fill, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    expect(s.approvals.listPending()[0].detail).toMatchObject({ reason: 'field' });
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    await pending;
    expect(next).not.toHaveBeenCalled();
  });

  it('never takes the password-field-only switch from the caller', async () => {
    const s = onLoginPage();
    const next = vi.fn(async () => successResponse({ success: true, filled: true }));
    await guardSecrets({ ...fill, payload: { ...fill.payload, value: 'plain', password_field_only: true } }, s.state, next, { agent: null }, reachedVault(s.state));
    await guardSecrets({ ...fill, payload: { ...fill.payload, password_field_only: false } }, s.state, next, { agent: null }, reachedVault(s.state));
    expect(typed(next)).toEqual([
      { session_id: 'w', selector: '#user', value: 'plain' },
      { session_id: 'w', selector: '#user', value: WEB_VALUE, password_field_only: true },
    ]);
  });
});

describe('the page after a page a secret was typed into', () => {
  async function filledThenSent(url: string) {
    const s = setup();
    s.open('w', WEB_ASSET, 'web');
    s.pages.set('w', 'https://portal.example.com/login');
    const fill = vi.fn(async () => successResponse({ success: true, filled: true }));
    await guardSecrets({ type: 'WebSessionFillInput', payload: { session_id: 'w', selector: '#pw', value: `{{secret:${WEB_SECRET}}}` } }, s.state, fill, { agent: null }, reachedVault(s.state));
    s.navigate('w', url);
    return s;
  }

  it.each(['WebSessionGetUrl', 'WebSessionGetTitle', 'WebSessionGetTabs', 'WebSessionGetElements', 'WebSessionScreenshot', 'WebSessionReadContent'])(
    '%s asks when a form sent with GET put the secret in the address',
    async (type) => {
      const s = await filledThenSent(`https://portal.example.com/login?user=a&pw=${encodeURIComponent(WEB_VALUE)}`);
      const next = vi.fn(async () => successResponse({}));
      const pending = guardSecrets({ type, payload: { session_id: 'w' } }, s.state, next, { agent: null }, reachedVault(s.state));
      await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
      expect(s.approvals.listPending()[0].detail).toMatchObject({ type: 'tool_call', reason: 'page_has_secret' });
      s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
      expect(await pending).toMatchObject({ payload: { code: 'APPROVAL_DENIED' } });
      expect(next).not.toHaveBeenCalled();
    },
  );

  it('is read with no question when its address holds no secret, and the page after it too', async () => {
    const s = await filledThenSent('https://portal.example.com/home');
    const next = vi.fn(async () => successResponse({}));
    await guardSecrets({ type: 'WebSessionGetUrl', payload: { session_id: 'w' } }, s.state, next, { agent: null }, reachedVault(s.state));
    await guardSecrets({ type: 'WebSessionScreenshot', payload: { session_id: 'w' } }, s.state, next, { agent: null }, reachedVault(s.state));
    s.navigate('w', `https://portal.example.com/x?pw=${encodeURIComponent(WEB_VALUE)}`);
    await guardSecrets({ type: 'WebSessionGetUrl', payload: { session_id: 'w' } }, s.state, next, { agent: null }, reachedVault(s.state));
    expect(next).toHaveBeenCalledTimes(3);
    expect(s.approvals.listPending()).toEqual([]);
  });
});

describe('input on a page a secret was typed into', () => {
  async function filledLoginPage() {
    const s = setup();
    s.open('w', WEB_ASSET, 'web');
    s.pages.set('w', 'https://portal.example.com/login');
    const fill = vi.fn(async () => successResponse({ success: true, filled: true }));
    await guardSecrets({ type: 'WebSessionFillInput', payload: { session_id: 'w', selector: '#pw', value: `{{secret:${WEB_SECRET}}}` } }, s.state, fill, { agent: null }, reachedVault(s.state));
    expect(s.approvals.listPending()).toEqual([]);
    return s;
  }

  const CARRYING: Array<[string, string, Record<string, unknown>]> = [
    ['Ctrl+C', 'WebSessionSendKey', { key: 'c', modifiers: ['ctrl'] }],
    ['Cmd+C', 'WebSessionSendKey', { key: 'c', modifiers: ['cmd'] }],
    ['Cmd+X', 'WebSessionSendKey', { key: 'x', modifiers: ['meta'] }],
    ['Ctrl+Insert', 'WebSessionSendKey', { key: 'Insert', modifiers: ['control'] }],
    ['Shift+Delete', 'WebSessionSendKey', { key: 'Delete', modifiers: ['shift'] }],
    ['Ctrl+A', 'WebSessionSendKey', { key: 'a', modifiers: ['Control'] }],
    ['Shift+Left', 'WebSessionSendKey', { key: 'Left', modifiers: ['shift'] }],
    ['Tab', 'WebSessionSendKey', { key: 'Tab', modifiers: [] }],
    ['the context menu key', 'WebSessionSendKey', { key: 'ContextMenu' }],
    ['a right click', 'WebSessionClick', { x: 5, y: 5, button: 'right' }],
    ['a double click', 'WebSessionClick', { x: 5, y: 5, button: 'left', double_click: true }],
    ['a drag', 'WebSessionMouseDrag', { from_x: 1, from_y: 1, to_x: 90, to_y: 1 }],
  ];

  it.each(CARRYING)('%s asks, says why, and Deny sends nothing', async (_name, type, input) => {
    const s = await filledLoginPage();
    const next = vi.fn(async () => successResponse({ success: true }));
    const pending = guardSecrets({ type, payload: { session_id: 'w', ...input } }, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    expect(s.approvals.listPending()[0]).toMatchObject({
      kind: 'always_ask',
      choices: ['once', 'deny'],
      detail: { type: 'tool_call', target: 'w name', reason: 'page_has_secret' },
    });
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
    expect(next).not.toHaveBeenCalled();
  });

  it('shows the keys in the question, and Once sends them to that page', async () => {
    const s = await filledLoginPage();
    const next = vi.fn(async () => successResponse({ success: true }));
    const pending = guardSecrets({ type: 'WebSessionSendKey', payload: { session_id: 'w', key: 'c', modifiers: ['ctrl'] } }, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    expect(s.approvals.listPending()[0].detail).toMatchObject({ tool: 'website_send_key', summary: 'ctrl+c' });
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'once' });
    expect(await pending).toMatchObject({ type: 'Success' });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the page changed while the question was open', async () => {
    const s = await filledLoginPage();
    const next = vi.fn();
    const pending = guardSecrets({ type: 'WebSessionMouseDrag', payload: { session_id: 'w', from_x: 1, from_y: 1, to_x: 9, to_y: 9 } }, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    s.navigate('w', 'https://portal.example.com/home');
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'once' });
    expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'DESTINATION_CHANGED' } });
    expect(next).not.toHaveBeenCalled();
  });

  it('sends input that selects and copies nothing with no question: a click, typing, caret keys, the pointer', async () => {
    const s = await filledLoginPage();
    const next = vi.fn(async () => successResponse({ success: true }));
    const inputs: Array<[string, Record<string, unknown>]> = [
      ['WebSessionClick', { x: 5, y: 5 }],
      ['WebSessionClick', { x: 5, y: 5, button: 'left', double_click: false }],
      ['WebSessionSendKey', { key: 'Enter', modifiers: [] }],
      ['WebSessionSendKey', { key: 'a' }],
      ['WebSessionSendKey', { key: 'A', modifiers: ['shift'] }],
      ['WebSessionSendKey', { key: 'ArrowDown' }],
      ['WebSessionType', { text: 'hello' }],
      ['WebSessionMouseMove', { x: 1, y: 1 }],
      ['WebSessionMouseScroll', { x: 1, y: 1, delta_y: 100 }],
      ['WebSessionClickElement', { selector: '#submit' }],
    ];
    for (const [type, input] of inputs) {
      await guardSecrets({ type, payload: { session_id: 'w', ...input } }, s.state, next, { agent: null }, reachedVault(s.state));
    }
    expect(next).toHaveBeenCalledTimes(inputs.length);
    expect(s.approvals.listPending()).toEqual([]);
  });

  it('sends copy keys with no question to a page no secret was typed into, and once the tab loads another page', async () => {
    const s = setup();
    s.open('w', WEB_ASSET, 'web');
    s.pages.set('w', 'https://portal.example.com/login');
    const next = vi.fn(async () => successResponse({ success: true }));
    const copy = { type: 'WebSessionSendKey', payload: { session_id: 'w', key: 'c', modifiers: ['ctrl'] } };
    await guardSecrets(copy, s.state, next, { agent: null }, reachedVault(s.state));
    const fill = vi.fn(async () => successResponse({ success: true, filled: true }));
    await guardSecrets({ type: 'WebSessionFillInput', payload: { session_id: 'w', selector: '#pw', value: `{{secret:${WEB_SECRET}}}` } }, s.state, fill, { agent: null }, reachedVault(s.state));
    s.navigate('w', 'https://portal.example.com/home');
    await guardSecrets(copy, s.state, next, { agent: null }, reachedVault(s.state));
    expect(next).toHaveBeenCalledTimes(2);
    expect(s.approvals.listPending()).toEqual([]);
  });
});

describe('pasting while a web page holds a secret typed into it', () => {
  /** The agent filled the login page in one tab, and now works in another tab of the same session. */
  function anotherTabOfAFilledSession() {
    const s = setup();
    s.open('w', WEB_ASSET, 'web');
    s.pages.set('w', 'https://elsewhere.example.net/form');
    s.otherTabs.add('w');
    return s;
  }

  const PASTING: Array<[string, string, Record<string, unknown>]> = [
    ['Ctrl+V', 'WebSessionSendKey', { key: 'v', modifiers: ['ctrl'] }],
    ['Cmd+V', 'WebSessionSendKey', { key: 'V', modifiers: ['cmd'] }],
    ['Ctrl+Shift+V', 'WebSessionSendKey', { key: 'v', modifiers: ['control', 'shift'] }],
    ['Shift+Insert', 'WebSessionSendKey', { key: 'Insert', modifiers: ['shift'] }],
    ['the context menu key', 'WebSessionSendKey', { key: 'ContextMenu' }],
    ['Shift+F10', 'WebSessionSendKey', { key: 'F10', modifiers: ['shift'] }],
    ['a right click', 'WebSessionClick', { x: 5, y: 5, button: 'right' }],
    ['a middle click', 'WebSessionClick', { x: 5, y: 5, button: 'middle' }],
    ['a drag and drop', 'WebSessionMouseDrag', { from_x: 1, from_y: 1, to_x: 90, to_y: 1 }],
  ];

  it.each(PASTING)('%s on another tab asks, says why, and Deny sends nothing', async (_name, type, input) => {
    const s = anotherTabOfAFilledSession();
    const next = vi.fn(async () => successResponse({ success: true }));
    const pending = guardSecrets({ type, payload: { session_id: 'w', ...input } }, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    expect(s.approvals.listPending()[0]).toMatchObject({ kind: 'always_ask', detail: { type: 'tool_call', reason: 'page_has_secret' } });
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
    expect(next).not.toHaveBeenCalled();
  });

  it('asks on the page after the filled one too, while it carries the secret', async () => {
    const s = setup();
    s.open('w', WEB_ASSET, 'web');
    s.pages.set('w', 'https://portal.example.com/login');
    const fill = vi.fn(async () => successResponse({ success: true, filled: true }));
    await guardSecrets({ type: 'WebSessionFillInput', payload: { session_id: 'w', selector: '#pw', value: `{{secret:${WEB_SECRET}}}` } }, s.state, fill, { agent: null }, reachedVault(s.state));
    s.navigate('w', 'https://portal.example.com/home');
    const next = vi.fn(async () => successResponse({ success: true }));
    const pending = guardSecrets({ type: 'WebSessionSendKey', payload: { session_id: 'w', key: 'v', modifiers: ['ctrl'] } }, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    await pending;
    expect(next).not.toHaveBeenCalled();

    s.navigate('w', 'https://portal.example.com/later');
    await guardSecrets({ type: 'WebSessionSendKey', payload: { session_id: 'w', key: 'v', modifiers: ['ctrl'] } }, s.state, next, { agent: null }, reachedVault(s.state));
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('asks in another web session too, and pastes with no question once no page holds the secret', async () => {
    const s = setup();
    s.open('w', WEB_ASSET, 'web');
    s.pages.set('w', 'https://portal.example.com/login');
    s.pages.set('w2', 'https://elsewhere.example.net/form');
    const fill = vi.fn(async () => successResponse({ success: true, filled: true }));
    await guardSecrets({ type: 'WebSessionFillInput', payload: { session_id: 'w', selector: '#pw', value: `{{secret:${WEB_SECRET}}}` } }, s.state, fill, { agent: null }, reachedVault(s.state));
    const paste = { type: 'WebSessionSendKey', payload: { session_id: 'w2', key: 'v', modifiers: ['ctrl'] } };
    const next = vi.fn(async () => successResponse({ success: true }));
    const pending = guardSecrets(paste, s.state, next, { agent: null }, reachedVault(s.state));
    await vi.waitFor(() => expect(s.approvals.listPending()).toHaveLength(1));
    s.approvals.answer(s.approvals.listPending()[0].request_id, { choice: 'deny', note: null });
    await pending;
    expect(next).not.toHaveBeenCalled();

    s.valuesGone.add('w');
    await guardSecrets(paste, s.state, next, { agent: null }, reachedVault(s.state));
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('leaves copy keys, clicks and typing on another tab alone, and paste in a session that holds no secret', async () => {
    const s = anotherTabOfAFilledSession();
    const next = vi.fn(async () => successResponse({ success: true }));
    for (const [type, input] of [
      ['WebSessionSendKey', { key: 'c', modifiers: ['ctrl'] }],
      ['WebSessionClick', { x: 5, y: 5 }],
      ['WebSessionClick', { x: 5, y: 5, double_click: true }],
      ['WebSessionType', { text: 'hello' }],
    ] as const) {
      await guardSecrets({ type, payload: { session_id: 'w', ...input } }, s.state, next, { agent: null }, reachedVault(s.state));
    }
    s.otherTabs.delete('w');
    await guardSecrets({ type: 'WebSessionSendKey', payload: { session_id: 'w', key: 'v', modifiers: ['ctrl'] } }, s.state, next, { agent: null }, reachedVault(s.state));
    expect(next).toHaveBeenCalledTimes(5);
    expect(s.approvals.listPending()).toEqual([]);
  });
});

describe('a request held up before anything about it is decided', () => {
  it('never runs once its caller stopped waiting, whatever the page checks find later', async () => {
    const s = setup();
    s.open('w', WEB_ASSET, 'web');
    s.pages.set('w', 'https://portal.example.com/login');
    let answer!: () => void;
    s.state.webManager.beforeAgentRequest = () => new Promise<void>((resolve) => {
      answer = resolve;
    });
    const gone = new AbortController();
    const next = vi.fn(async () => successResponse({ success: true }));
    const pending = guardSecrets({ type: 'WebSessionClick', payload: { session_id: 'w', x: 1, y: 1 } }, s.state, next, { agent: null, signal: gone.signal }, reachedVault(s.state));
    gone.abort();
    answer();
    expect(await pending).toMatchObject({ type: 'Error', payload: { code: 'CALLER_GONE' } });
    expect(next).not.toHaveBeenCalled();
  });
});
