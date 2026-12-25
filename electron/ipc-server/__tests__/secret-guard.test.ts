// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSecretScrubber, guardSecrets, scrubberFor } from '../secret-guard.js';
import { credentialGetResponse } from '../credential-reveal.js';
import { ApprovalQueue } from '../../services/approval-queue.js';
import { successResponse } from '../ipc-response.js';
import { reachedVault } from './reached-vault-fake.js';
import { MANUAL, SessionRegistry } from '../../services/session-record.js';

/** The selected personal vault: its registry entry is the vault the tools act on. */
const SELECTED = { isUnlocked: (): boolean => true };

const SECRET = '11111111-2222-4333-8444-555555555555';
const OWNER = '99999999-2222-4333-8444-555555555555';

function fakeVault(unlocked = true) {
  const rows: Record<string, { name: string; entry_type: string; password: string | null; username: string | null; config: Record<string, unknown> }> = {
    [SECRET]: { name: 'Local admin', entry_type: 'credential', password: 'hunter2-long', username: null, config: { embedded: { owner_id: OWNER, label: 'Local admin' } } },
    [OWNER]: { name: 'web-01', entry_type: 'ssh', password: null, username: 'root', config: {} },
  };
  return {
    isUnlocked: () => unlocked,
    contentStamp: () => null,
    listEntries: () => Object.entries(rows).map(([id, r]) => ({ id, name: r.name, entry_type: r.entry_type, config: r.config, updated_at: '2026-01-01T00:00:00.000Z' })),
    getEntry: (id: string) => ({ password: rows[id].password, private_key: null }),
    getEntryMeta: (id: string) => {
      if (!rows[id]) throw new Error('not found');
      return { name: rows[id].name, entry_type: rows[id].entry_type, host: null, config: rows[id].config };
    },
    resolveCredential: () => null,
    getCredential: (id: string) => {
      const r = rows[id];
      if (!r) throw new Error('not found');
      return {
        id, name: r.name, username: r.username, password: r.password, domain: null, private_key: null, totp_secret: null, tags: [],
        credential_type: null, public_key: null, fingerprint: null, totp_issuer: null, totp_label: null, totp_algorithm: null,
        totp_digits: null, totp_period: null, created_at: 'x', updated_at: 'x',
      };
    },
  };
}

let vault = fakeVault();
// Sessions of the secret's own asset, so the typing rule lets refs through without asking.
const sessions = new SessionRegistry();
for (const [id, type] of [['s', 'ssh'], ['c', 'rdp']]) {
  sessions.register({
    session_id: id, name: id, connection_type: type, host: null, port: null, status: 'connected', created_at: 0,
    origin: { vault: { kind: 'personal', vaultId: 'lin-mine' }, entryId: OWNER, openedBy: MANUAL },
  });
}
const state = {
  mcpConnections: sessions,
  webManager: {
    getUrl: (): string => { throw new Error('not a web session'); },
    getFocusedFrameUrl: (): string | null => { throw new Error('not a web session'); },
    agentPage: () => { throw new Error('not a web session'); },
    markAgentPage: () => { throw new Error('not a web session'); },
    beforeAgentRequest: async () => {},
    agentEditsText: () => () => undefined,
  },
  // Every destination is pinned on this device: these tests are about refs and scrubbing.
  destinationPins: { matches: () => true, pin: () => {} },
  getActiveVault: () => vault,
  vault: SELECTED,
  currentVaultPath: '/data/Work.conduit',
  openVaults: { list: () => [{ id: 'lin-mine', vault: SELECTED }] },
  teamVaultManager: { getActiveVaultId: () => null, getActiveVaultName: () => null },
  approvalQueue: new ApprovalQueue(),
};

beforeEach(() => {
  vault = fakeVault();
  clearSecretScrubber();
});

/** Answers Once to the question the request raises: a terminal shows what is typed into it, so typing there always asks. */
async function allowOnce(reason: string) {
  await vi.waitFor(() => expect(state.approvalQueue.listPending()).toHaveLength(1));
  const [question] = state.approvalQueue.listPending();
  expect(question.detail).toMatchObject({ type: 'type_secret', reason });
  state.approvalQueue.answer(question.request_id, { choice: 'once' });
}

describe('guardSecrets', () => {
  it('types the real value but hands back only the ref', async () => {
    const next = vi.fn(async (req: { payload?: Record<string, unknown> }) =>
      successResponse({ output: `ran: ${req.payload?.command as string}`, exit_code: 0 }));
    const pending = guardSecrets(
      { type: 'TerminalExecute', payload: { session_id: 's', command: `echo {{secret:${SECRET}|Local admin}}` } },
      state,
      next,
      { agent: null },
      reachedVault(state),
    );
    await allowOnce('command');
    const res = await pending;
    expect(next.mock.calls[0][0].payload?.command).toBe('echo hunter2-long');
    expect(res.payload).toEqual({ output: `ran: echo {{secret:${SECRET}|Local admin}}`, exit_code: 0 });
  });

  it('substitutes refs inside terminal keystroke bytes', async () => {
    const next = vi.fn(async (_req: { payload?: Record<string, unknown> }) => successResponse({ screen: '' }));
    const data = Array.from(new TextEncoder().encode(`{{secret:${SECRET}}}\r`));
    const pending = guardSecrets({ type: 'TerminalSendKeys', payload: { session_id: 's', data } }, state, next, { agent: null }, reachedVault(state));
    await allowOnce('terminal');
    await pending;
    const sent = new TextDecoder().decode(Uint8Array.from(next.mock.calls[0][0].payload?.data as number[]));
    expect(sent).toBe('hunter2-long\r');
  });

  it('refuses refs in page scripts and unknown refs', async () => {
    const next = vi.fn();
    const js = await guardSecrets({ type: 'WebSessionExecuteJs', payload: { session_id: 's', code: `"{{secret:${SECRET}}}"` } }, state, next, { agent: null }, reachedVault(state));
    expect(js).toMatchObject({ type: 'Error', payload: { code: 'SECRET_REF_ERROR' } });
    const unknown = await guardSecrets({ type: 'RdpType', payload: { connection_id: 'c', text: '{{secret:00000000-2222-4333-8444-555555555555}}' } }, state, next, { agent: null }, reachedVault(state));
    expect(unknown).toMatchObject({ type: 'Error', payload: { code: 'SECRET_REF_ERROR' } });
    expect(next).not.toHaveBeenCalled();
  });

  it('fails clearly when the vault is locked', async () => {
    vault = fakeVault(false);
    const res = await guardSecrets({ type: 'VncType', payload: { connection_id: 'c', text: `{{secret:${SECRET}}}` } }, state, vi.fn(), { agent: null }, reachedVault(state));
    expect(res).toMatchObject({ type: 'Error', payload: { code: 'VAULT_LOCKED' } });
  });

  it('scrubs secrets that show up in read results', async () => {
    const next = vi.fn(async () => successResponse({ content: 'DB_PASSWORD=hunter2-long' }));
    const res = await guardSecrets({ type: 'TerminalReadScreen', payload: { session_id: 's' } }, state, next, { agent: null }, reachedVault(state));
    expect(res.payload).toEqual({ content: `DB_PASSWORD={{secret:${SECRET}|Local admin}}` });
  });

  it.each(['WebSessionGetTabs', 'ConnectionList'])('scrubs page titles and addresses %s reads', async (type) => {
    const next = vi.fn(async () => successResponse({ tabs: [{ title: 'Reset done: hunter2-long', url: 'https://a.example/?pw=hunter2-long' }] }));
    const res = await guardSecrets({ type, payload: { session_id: 'w' } }, state, next, { agent: null }, reachedVault(state));
    expect(JSON.stringify(res.payload)).not.toContain('hunter2-long');
  });

  it('scrubs other text with every vault given, and offers no scrubber with none', () => {
    expect(scrubberFor([vault])?.('mysql -phunter2-long')).toBe(`mysql -p{{secret:${SECRET}|Local admin}}`);
    expect(scrubberFor([])).toBeNull();
  });

  describe('when the vault blocks reads before the reply is scrubbed (another device took it over)', () => {
    function blockReads(reason: string | null): void {
      vault.listEntries = () => {
        throw Object.assign(new Error('Vault is locked'), { name: 'VaultLockedError', reason });
      };
    }

    it('withholds a reply it cannot scrub and answers VAULT_LOCKED with the reason', async () => {
      const next = vi.fn(async () => {
        blockReads('open_elsewhere');
        return successResponse({ content: 'DB_PASSWORD=hunter2-long' });
      });
      const res = await guardSecrets({ type: 'TerminalReadScreen', payload: { session_id: 's' } }, state, next, { agent: null }, reachedVault(state));
      expect(res).toEqual({
        type: 'Error',
        payload: { code: 'VAULT_LOCKED', message: 'This vault is open on another device. Open it here to use it.', reason: 'open_elsewhere' },
      });
    });

    it('withholds an error reply that quotes the typed secret, and says only that the vault is locked', async () => {
      const next = vi.fn(async (req: { payload?: Record<string, unknown> }) => {
        blockReads(null);
        return { type: 'Error' as const, payload: { code: 'TERMINAL_BUSY', message: `busy running ${req.payload?.command as string}` } };
      });
      const pending = guardSecrets(
        { type: 'TerminalExecute', payload: { session_id: 's', command: `echo {{secret:${SECRET}}}` } },
        state,
        next,
        { agent: null },
        reachedVault(state),
      );
      await allowOnce('command');
      const res = await pending;
      expect(next.mock.calls[0][0].payload?.command).toBe('echo hunter2-long');
      expect(res).toEqual({ type: 'Error', payload: { code: 'VAULT_LOCKED', message: 'Vault is locked' } });
    });

    it('a scrub that fails for another reason rejects the request rather than sending the reply unscrubbed', async () => {
      vault.listEntries = () => {
        throw new Error('database is corrupt');
      };
      const next = vi.fn(async () => successResponse({ content: 'DB_PASSWORD=hunter2-long' }));
      await expect(guardSecrets({ type: 'TerminalReadScreen', payload: { session_id: 's' } }, state, next, { agent: null }, reachedVault(state))).rejects.toThrow('database is corrupt');
    });
  });

  it('passes other requests through untouched', async () => {
    const payload = { query: 'hunter2-long' };
    const next = vi.fn(async (_req: { payload?: Record<string, unknown> }) => successResponse({ echoed: 'hunter2-long' }));
    const res = await guardSecrets({ type: 'EntrySearch', payload }, state, next, { agent: null }, reachedVault(state));
    expect(next.mock.calls[0][0].payload).toBe(payload);
    expect(res.payload).toEqual({ echoed: 'hunter2-long' });
  });
});

describe('credentialGetResponse', () => {
  it('returns refs and no values without reveal', async () => {
    const res = await credentialGetResponse({ id: SECRET }, state, null, reachedVault(state));
    expect(res.payload).toMatchObject({ password: null, revealed: false, password_ref: `{{secret:${SECRET}|Local admin}}` });
  });

  it('needs a purpose, then asks an always-ask question naming the vault, and Once shows the value', async () => {
    const approvals = new ApprovalQueue();
    const asked = vi.fn();
    approvals.setNotifier({ asked, answered: vi.fn() });
    const s = { ...state, approvalQueue: approvals };

    expect(await credentialGetResponse({ id: SECRET, reveal: true }, s, null, reachedVault(s))).toMatchObject({ payload: { code: 'INVALID_ARGUMENT' } });

    const pending = credentialGetResponse({ id: SECRET, reveal: true, purpose: 'show the user' }, s, { id: 'a', pid: 1, client: 'claude-code' }, reachedVault(s));
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    const question = asked.mock.calls[0][0];
    expect(question).toMatchObject({
      kind: 'always_ask',
      choices: ['once', 'deny'],
      vault: { id: '/data/Work.conduit', name: 'Work' },
      agent_name: 'Claude Code',
      detail: { type: 'reveal', secret_kind: 'secret', target_id: SECRET, target_name: 'Local admin', owner_name: 'web-01', purpose: 'show the user' },
    });
    approvals.answer(question.request_id, { choice: 'once' });
    expect((await pending).payload).toMatchObject({ password: 'hunter2-long', revealed: true });
  });

  it('passes the user\'s Deny note to the agent and shows no value', async () => {
    const approvals = new ApprovalQueue();
    const s = { ...state, approvalQueue: approvals };
    const pending = credentialGetResponse({ id: SECRET, reveal: true, purpose: 'x' }, s, null, reachedVault(s));
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    approvals.answer(approvals.listPending()[0].request_id, { choice: 'deny', note: 'type it with the ref' });
    const res = await pending;
    expect(res).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
    expect(JSON.stringify(res)).toContain('type it with the ref');
    expect(JSON.stringify(res)).not.toContain('hunter2-long');
  });

  it('takes the question down and shows nothing when the agent disconnects while it waits', async () => {
    const approvals = new ApprovalQueue();
    const s = { ...state, approvalQueue: approvals };
    const gone = new AbortController();
    const pending = credentialGetResponse({ id: SECRET, reveal: true, purpose: 'x' }, s, null, reachedVault(s), gone.signal);
    await vi.waitFor(() => expect(approvals.listPending()).toHaveLength(1));
    gone.abort();
    expect(approvals.listPending()).toEqual([]);
    const res = await pending;
    expect(res).toMatchObject({ type: 'Error', payload: { code: 'APPROVAL_DENIED' } });
    expect(JSON.stringify(res)).not.toContain('hunter2-long');
  });

  it('waits for an answer however long it takes, even with no window to ask in', async () => {
    vi.useFakeTimers();
    try {
      const approvals = new ApprovalQueue();
      const s = { ...state, approvalQueue: approvals };
      let settled = false;
      const pending = credentialGetResponse({ id: SECRET, reveal: true, purpose: 'x' }, s, null, reachedVault(s)).finally(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(7 * 24 * 60 * 60 * 1000);
      expect(settled).toBe(false);
      approvals.answer(approvals.listPending()[0].request_id, { choice: 'once' });
      expect((await pending).payload).toMatchObject({ revealed: true });
    } finally {
      vi.useRealTimers();
    }
  });
});
