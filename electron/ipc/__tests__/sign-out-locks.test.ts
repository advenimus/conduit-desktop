// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp, PERSONAL_PATH, PERSONAL_LINEAGE, TEAM_ID, type SignedInApp } from './sign-out-fakes.js';

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, ipcMain: { handle: vi.fn() } }));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../../services/env-config.js', () => ({ getSocketPath: () => '/tmp/x.sock', isNamedPipe: () => false }));
vi.mock('../settings.js', () => ({ readSettings: () => ({ allow_external_agents: true, external_agent_mode: 'full_auto' }), fullAutoAllowed: () => false }));

const { handleRequest } = await import('../../ipc-server/server.js');
const { conduitChatToken } = await import('../../ipc-server/__tests__/conduit-chat-token.js');
const { resetSessionClaimsForTest } = await import('../../ipc-server/agent-sessions.js');
const { signOutOfApp, lockWhenAccountEnds } = await import('../sign-out-lock.js');
const { registerApprovalHandlers } = await import('../approval.js');
const { ApprovalQueue } = await import('../../services/approval-queue.js');
const { onPersonalLocked } = await import('../vault-events.js');
const { FakeIpc } = await import('./sync-fakes.js');

type State = Parameters<typeof handleRequest>[1];
const OUTSIDE = { id: 'outside-1', pid: 4242, client: 'some-program' };

beforeEach(() => resetSessionClaimsForTest());
afterEach(() => vi.restoreAllMocks());

/** What the Sign Out button runs (auth_sign_out). */
const userSignsOut = (app: SignedInApp) => signOutOfApp(app.state as never);

const ask = (app: SignedInApp, type: string, payload: Record<string, unknown>, token?: string) =>
  handleRequest({ type, payload, agent: OUTSIDE, token }, app.state as unknown as State);

describe('after the user signs out', () => {
  it('main holds no vault unlocked', async () => {
    const app = signedInApp();
    await userSignsOut(app);
    expect({ personal: app.personal.isUnlocked(), team: app.state.teamVaultManager.openVaultIds() }).toEqual({ personal: false, team: [] });
  });

  it('an outside agent cannot list or read entries', async () => {
    const app = signedInApp();
    await userSignsOut(app);
    expect((await ask(app, 'EntryList', {})).payload).toMatchObject({ code: 'VAULT_LOCKED' });
    expect((await ask(app, 'EntryGetInfo', { id: 'p1' })).type).toBe('Error');
  });

  it('an agent Conduit started cannot list entries', async () => {
    const app = signedInApp();
    await userSignsOut(app);
    const chat = conduitChatToken();
    const res = await ask(app, 'EntryList', {}, chat.token);
    chat.end();
    expect(res.payload).toMatchObject({ code: 'VAULT_LOCKED' });
  });

  it('the sessions of both vaults close', async () => {
    const app = signedInApp();
    await userSignsOut(app);
    expect(app.closedSessions).toEqual([
      [{ kind: 'personal', vaultId: PERSONAL_LINEAGE }],
      [{ kind: 'team', vaultId: TEAM_ID }],
    ]);
  });
});

/** What AppState runs from the start for every end of the account. */
const watchAccount = (app: SignedInApp) => lockWhenAccountEnds(app.state as never);

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('when the account ends without the Sign Out button', () => {
  it('ends native chats even before they use a vault, before asynchronous cleanup', async () => {
    const app = signedInApp();
    watchAccount(app);
    app.state.authService.adopt({ id: 'user-a' });
    expect(app.state.chatHost.open).toEqual(['still-thinking']);
    app.state.authService.adopt({ id: 'user-b' });
    expect(app.state.chatHost.open).toEqual([]);
    await settle();

    const out = signedInApp();
    watchAccount(out);
    const done = out.state.authService.signOut();
    expect(out.state.chatHost.open).toEqual([]);
    await done;
    await settle();
  });

  it('a forced sign-out (two-step sign-in required, suspended account) leaves no vault an agent can read', async () => {
    const app = signedInApp();
    watchAccount(app);
    await app.state.authService.signOut();
    await settle();
    expect(app.personal.isUnlocked()).toBe(false);
    expect(app.state.teamVaultManager.openVaultIds()).toEqual([]);
    expect((await ask(app, 'EntryList', {})).payload).toMatchObject({ code: 'VAULT_LOCKED' });
  });

  it('ends every agent terminal (terminal chats among them), on sign-out and when another account takes over', async () => {
    const out = signedInApp();
    watchAccount(out);
    await out.state.authService.signOut();
    await settle();
    expect(out.state.terminalManager.agentTerminals).toEqual([]);

    const other = signedInApp();
    watchAccount(other);
    other.state.authService.adopt({ id: 'user-b' });
    await settle();
    expect(other.state.terminalManager.agentTerminals).toEqual([]);
  });

  it('another account taking over the app locks the first account\'s vaults', async () => {
    const app = signedInApp();
    watchAccount(app);
    app.state.authService.adopt({ id: 'user-b' });
    await settle();
    expect(app.personal.isUnlocked()).toBe(false);
    expect(app.state.teamVaultManager.openVaultIds()).toEqual([]);
  });
});

describe('the leases and the account at sign-out', () => {
  it('the Sign Out button releases the leases, signs the account out and forgets saved unlocks, in that order', async () => {
    const app = signedInApp();
    const order: string[] = [];
    const signedOut = app.state.appSync.signedOut;
    app.state.appSync.signedOut = async () => {
      order.push(`release (personal unlocked: ${app.personal.isUnlocked()})`);
      await signedOut();
    };
    await signOutOfApp(app.state as never, () => void order.push(`forget (signed in: ${app.state.authService.getAuthState().user !== null})`));
    expect(order).toEqual(['release (personal unlocked: false)', 'forget (signed in: false)']);
  });

  it('a forced sign-out switches the leases to owner claims before locking; another account does not', async () => {
    const out = signedInApp();
    const released = vi.fn(async () => undefined);
    out.state.appSync.signedOut = released;
    watchAccount(out);
    await out.state.authService.signOut();
    await settle();
    expect(released).toHaveBeenCalledTimes(1);

    const other = signedInApp();
    const notReleased = vi.fn(async () => undefined);
    other.state.appSync.signedOut = notReleased;
    watchAccount(other);
    other.state.authService.adopt({ id: 'user-b' });
    await settle();
    expect(notReleased).not.toHaveBeenCalled();
  });

  it('a failed switch to owner claims is logged by name and the vaults still lock', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = signedInApp();
    app.state.appSync.signedOut = () => Promise.reject(new TypeError('offline'));
    watchAccount(app);
    await app.state.authService.signOut();
    await settle();
    expect(errors).toHaveBeenCalledWith('[vault-session] sign-out release failed', { name: 'TypeError' });
    expect(app.personal.isUnlocked()).toBe(false);
    errors.mockRestore();
  });
});

describe('what the user and waiting agents see', () => {
  it('the window is told the vaults locked', async () => {
    const app = signedInApp();
    await userSignsOut(app);
    expect(app.windowSends).toContainEqual(['vault-locked-by-system', { reason: 'signed-out' }]);
  });

  it('questions waiting on either vault are denied', async () => {
    const app = signedInApp();
    const queue = new ApprovalQueue();
    registerApprovalHandlers(
      {
        queue,
        getMainWindow: () => null,
        onLocked: (listener) => void onPersonalLocked((e) => listener(e.paths)),
        onTeamVaultClosed: (listener) => app.state.teamVaultManager.onClosed(listener),
        clearScrubber: () => undefined,
      },
      new FakeIpc(),
    );
    const question = (id: string) =>
      queue.ask({ kind: 'normal', vault: { id, name: id }, agent_name: 'some-program', detail: { type: 'tool_call', tool: 'entry_list', tool_class: 'look', target: null, summary: null } });
    const answers = Promise.all([question(PERSONAL_PATH), question(TEAM_ID)]);
    await userSignsOut(app);
    expect((await answers).map((a) => a.choice)).toEqual(['deny', 'deny']);
  });
});

describe('local mode (never signed in)', () => {
  it('opening the app signed out, then signing in, keeps the open vaults open', async () => {
    const app = signedInApp(false);
    watchAccount(app);
    app.state.authService.adopt({ id: 'user-a' });
    await settle();
    expect(app.personal.isUnlocked()).toBe(true);
    expect(app.state.teamVaultManager.openVaultIds()).toEqual([TEAM_ID]);
  });
});
