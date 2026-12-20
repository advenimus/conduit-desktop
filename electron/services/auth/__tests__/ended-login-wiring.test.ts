// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { account, AppwriteException, envConfig, functions, nodeAppwrite } from './appwrite-mocks.js';

vi.mock('node-appwrite', () => nodeAppwrite());
vi.mock('electron', () => ({ app: {}, net: {}, safeStorage: {} }));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}) }));
vi.mock('../../env-config.js', () => envConfig());
vi.mock('../../state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));

const { AuthService } = await import('../auth-service.js');
const { SESSION_ENDED_REASON } = await import('../ended-login.js');

interface Inside {
  currentState: { user: { id: string } | null; signOutReason?: string | null };
  useSession(secret: string | null): void;
}

function signedIn() {
  const svc = new AuthService();
  const inside = svc as unknown as Inside;
  inside.useSession('secret-a');
  inside.currentState = { user: { id: 'user-a' } };
  const heard = vi.fn();
  svc.onStateChange(heard);
  return { svc, heard };
}

const refusedAsGuest = () => Promise.reject(new AppwriteException('missing execute permission', 401, 'user_unauthorized'));
const guestAccount = () => Promise.reject(new AppwriteException('missing scopes', 401, 'general_unauthorized_scope'));

/** Lets the background account check and sign-out finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  functions.createExecution.mockReset();
  account.get.mockReset();
});

describe('a session the server ended while the app runs', () => {
  it('signs out with a plain reason when a call is refused and the account check confirms it', async () => {
    functions.createExecution.mockImplementation(refusedAsGuest);
    account.get.mockImplementation(guestAccount);
    const { svc, heard } = signedIn();
    const { error } = await svc.getDb().rpc('vault_session_peek', {});
    expect(error?.code).toBe('28000');
    await settle();
    expect(svc.getAuthState()).toMatchObject({ user: null, signOutReason: SESSION_ENDED_REASON });
    expect(heard).toHaveBeenCalledWith(expect.objectContaining({ user: null }));
  });

  it('stays signed in when the account check finds the session alive', async () => {
    functions.createExecution.mockImplementation(refusedAsGuest);
    account.get.mockResolvedValue({ $id: 'user-a' });
    const { svc, heard } = signedIn();
    await svc.getDb().rpc('vault_session_peek', {});
    await settle();
    expect(account.get).toHaveBeenCalledTimes(1);
    expect(svc.getAuthState().user).toEqual({ id: 'user-a' });
    expect(heard).not.toHaveBeenCalled();
  });

  it.each([
    ['a server error', 500, 'general_unknown'],
    ['a rate limit', 429, 'general_rate_limit_exceeded'],
  ])('does not check the account after %s', async (_what, code, type) => {
    functions.createExecution.mockImplementation(() => Promise.reject(new AppwriteException('x', code, type)));
    const { svc } = signedIn();
    await svc.getDb().rpc('vault_session_peek', {});
    await settle();
    expect(account.get).not.toHaveBeenCalled();
    expect(svc.getAuthState().user).toEqual({ id: 'user-a' });
  });

  it('does not check the account after a call that never reached the server', async () => {
    functions.createExecution.mockImplementation(() => Promise.reject(new TypeError('fetch failed')));
    const { svc } = signedIn();
    await Promise.resolve(svc.getDb().rpc('vault_session_peek', {})).catch(() => undefined);
    await settle();
    expect(account.get).not.toHaveBeenCalled();
    expect(svc.getAuthState().user).toEqual({ id: 'user-a' });
  });

  it('checks nothing in local mode, where no account is signed in', async () => {
    const svc = new AuthService();
    await svc.getDb().rpc('vault_session_peek', {});
    await settle();
    expect(functions.createExecution).not.toHaveBeenCalled();
    expect(account.get).not.toHaveBeenCalled();
  });
});
