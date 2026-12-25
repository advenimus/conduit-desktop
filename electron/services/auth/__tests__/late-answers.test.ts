// @vitest-environment node
// An answer that arrives after the account changed belongs to the account that asked.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { account, AppwriteException, envConfig, functions, nodeAppwrite } from './appwrite-mocks.js';

vi.mock('node-appwrite', () => nodeAppwrite());
vi.mock('electron', () => ({ app: {}, net: { isOnline: () => true }, safeStorage: {}, dialog: { showMessageBox: async () => ({ response: 0 }) } }));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}) }));
vi.mock('../../env-config.js', () => envConfig());
vi.mock('../../state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));
vi.mock('../fingerprint.js', () => ({ collectFingerprint: () => ({}) }));

const { AuthService } = await import('../auth-service.js');
type Service = InstanceType<typeof AuthService>;

const appwriteUser = (id: string) => ({ $id: id, email: `${id}@example.com`, emailVerification: true, registration: '2026-01-01T00:00:00.000Z', mfa: true });
const reply = (data: unknown) => ({ responseStatusCode: 200, responseBody: JSON.stringify({ data, error: null }) });
const profileOf = (id: string) => ({ id, display_name: id, tier_id: `tier-${id}`, is_team_member: false, created_at: 'c', updated_at: 'u', tier: null });

/** A promise the test settles, and a mark for when the app started waiting for it. */
function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const answer = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { answer, resolve, reject };
}

interface Call { table?: string; fn?: string; filters?: { column: string; value: string }[] }
let onProfile: (id: string) => Promise<ReturnType<typeof reply>>;
let onFingerprint: () => Promise<ReturnType<typeof reply>>;

const signIn = async (svc: Service, id: string) => {
  account.get.mockResolvedValueOnce(appwriteUser(id));
  await svc.handleDeepLinkSession(id, `${id}-session`, svc.beginSignIn());
};
const shown = (svc: Service) => ({ user: svc.getAuthState().user?.id ?? null, profile: svc.getAuthState().profile?.id ?? null, session: svc.getRealtimeOptions()?.sessionSecret ?? null });
const SECOND = { user: 'second', profile: 'second', session: 'second-session' };
const NOBODY = { user: null, profile: null, session: null };

beforeEach(() => {
  functions.createExecution.mockClear();
  onProfile = async (id) => reply(profileOf(id));
  onFingerprint = async () => reply({ abuse_score: 0, suspended: false });
  functions.createExecution.mockImplementation(async (req: unknown) => {
    const call = JSON.parse((req as { body: string }).body) as Call;
    if (call.table !== 'user_profiles') return onFingerprint();
    return onProfile(call.filters?.find((f) => f.column === 'id')?.value ?? '');
  });
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  account.get.mockReset();
});

describe('an answer for an account that is no longer signed in', () => {
  it.each([
    ['another account signed in', (svc: Service) => signIn(svc, 'second'), SECOND],
    ['the user signed out', (svc: Service) => svc.signOut(), NOBODY],
  ])('does not change who is signed in when a refresh ends after %s', async (_when, change, expected) => {
    const svc = new AuthService();
    await signIn(svc, 'first');
    const late = held<ReturnType<typeof appwriteUser>>();
    account.get.mockReturnValueOnce(late.answer);
    const refresh = svc.refreshSession();
    await change(svc);
    late.resolve(appwriteUser('first'));
    expect((await refresh).user?.id ?? null).toBe(expected.user);
    expect(shown(svc)).toEqual(expected);
  });

  it('keeps the second account when the first one\'s profile arrives after the switch', async () => {
    const svc = new AuthService();
    const late = held<ReturnType<typeof reply>>();
    onProfile = async (id) => (id === 'first' ? late.answer : reply(profileOf(id)));
    const first = signIn(svc, 'first');
    await vi.waitFor(() => expect(functions.createExecution).toHaveBeenCalled());
    await signIn(svc, 'second');
    late.resolve(reply(profileOf('first')));
    await first;
    expect(shown(svc)).toEqual(SECOND);
  });

  it.each([
    ['is answered', (late: ReturnType<typeof held<ReturnType<typeof appwriteUser>>>) => late.resolve(appwriteUser('first'))],
    ['is refused', (late: ReturnType<typeof held<ReturnType<typeof appwriteUser>>>) => late.reject(new AppwriteException('ended', 401, 'user_unauthorized'))],
    ['fails', (late: ReturnType<typeof held<ReturnType<typeof appwriteUser>>>) => late.reject(new Error('fetch failed'))],
  ])('keeps the account signed in meanwhile when restoring the saved session %s', async (_how, settle) => {
    const svc = new AuthService();
    const saved = { session_secret: 'first-session', expire: null, user: { id: 'first', email: 'first@example.com', email_confirmed_at: 'x', created_at: 'c' } };
    (svc as unknown as { loadPersistedSession: () => Promise<unknown> }).loadPersistedSession = async () => saved;
    const late = held<ReturnType<typeof appwriteUser>>();
    account.get.mockReturnValueOnce(late.answer);
    const start = svc.initialize();
    await vi.waitFor(() => expect(account.get).toHaveBeenCalled());
    await signIn(svc, 'second');
    settle(late);
    expect((await start).user?.id).toBe('second');
    expect(shown(svc)).toEqual(SECOND);
  });

  it('keeps the account that signs in while the sign-out of the first one still waits for the server', async () => {
    const svc = new AuthService();
    await signIn(svc, 'first');
    const late = held<object>();
    account.deleteSession.mockReturnValueOnce(late.answer);
    const signOut = svc.signOut();
    await signIn(svc, 'second');
    late.resolve({});
    await signOut;
    expect(shown(svc)).toEqual(SECOND);
  });

  it('does not hand the second account an access token of the first', async () => {
    const svc = new AuthService();
    await signIn(svc, 'first');
    const late = held<Response>();
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(late.answer).mockResolvedValueOnce(new Response(JSON.stringify({ jwt: 'second-jwt' }), { status: 201 })));
    const asked = svc.getAccessToken();
    await signIn(svc, 'second');
    late.resolve(new Response(JSON.stringify({ jwt: 'first-jwt' }), { status: 201 }));
    expect(await asked).toBeNull();
    expect(await svc.getAccessToken()).toBe('second-jwt');
  });

  it('does not sign the second account out when the first one is suspended', async () => {
    const svc = new AuthService();
    const late = held<ReturnType<typeof reply>>();
    const asked = vi.fn();
    onFingerprint = async () => { asked(); return late.answer; };
    await signIn(svc, 'first');
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    onFingerprint = async () => reply({ abuse_score: 0, suspended: false });
    await signIn(svc, 'second');
    late.resolve(reply({ abuse_score: 9, suspended: true }));
    await new Promise((done) => setTimeout(done, 20));
    expect(shown(svc)).toEqual(SECOND);
  });

  it('still signs out a suspended account that is signed in', async () => {
    const svc = new AuthService();
    onFingerprint = async () => reply({ abuse_score: 9, suspended: true });
    await signIn(svc, 'first');
    await vi.waitFor(() => expect(shown(svc)).toEqual(NOBODY));
  });
});
