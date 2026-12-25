// @vitest-environment jsdom
// The window and the app after a sign-out: the real store, handler and auth service together.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { account, envConfig, functions, nodeAppwrite } from '../../electron/services/auth/__tests__/appwrite-mocks.ts';

const app = vi.hoisted(() => {
  const handlers = new Map();
  window.electron = {
    platform: 'darwin', on: () => () => {}, send: () => {}, removeListener: () => {},
    invoke: async (channel, args) => structuredClone((await handlers.get(channel)?.(null, args)) ?? {}),
  };
  return { handlers, state: {} };
});
vi.mock('node-appwrite', () => nodeAppwrite());
vi.mock('electron', () => ({
  ipcMain: { handle: (channel, fn) => app.handlers.set(channel, fn) },
  shell: {}, app: {}, safeStorage: {}, dialog: { showMessageBox: async () => ({ response: 0 }) }, net: { isOnline: () => true },
}));
vi.mock('../../electron/services/env-config.ts', () => envConfig());
vi.mock('../../electron/services/state.ts', () => ({ AppState: { getInstance: () => app.state } }));
vi.mock('../../electron/services/auth/fingerprint.ts', () => ({ collectFingerprint: () => ({}) }));
vi.mock('../../electron/ipc/settings.ts', () => ({ readSettings: () => ({}), writeSettings: () => {} }));
vi.mock('../../electron/ipc/vault-locks.ts', () => ({ lockOpenVaults: async () => false }));
vi.mock('../../electron/ipc/auto-unlock-lifecycle.ts', () => ({ forgetAll: () => {} }));
vi.mock('../../electron/ipc/vault-trust.ts', () => ({ endAllTrust: async () => {} }));
vi.mock('../../electron/ipc/startup-vault.ts', () => ({ lifecycleDeps: () => ({}) }));

const { AuthService } = await import('../../electron/services/auth/auth-service.ts');
const { registerAuthHandlers } = await import('../../electron/ipc/auth.ts');
const { useAuthStore } = await import('../../src/stores/authStore.ts');
const { switchAccount } = await import('../../src/components/sync/plan-actions.ts');

const profile = (id) => ({ id, display_name: id, tier_id: 'free', is_team_member: true, tier: null });
let service;

async function signIn(id) {
  account.get.mockResolvedValueOnce({ $id: id, email: `${id}@example.com`, emailVerification: true, registration: '2026-01-01T00:00:00.000Z', mfa: true });
  await service.handleDeepLinkSession(id, `${id}-session`, service.beginSignIn());
}

beforeEach(async () => {
  for (const level of ['log', 'warn', 'error']) vi.spyOn(console, level).mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['setInterval'] });
  functions.createExecution.mockImplementation(async ({ body }) => {
    const call = JSON.parse(body);
    const data = call.table === 'user_profiles' ? profile(call.filters.find((f) => f.column === 'id').value) : { suspended: false };
    return { responseStatusCode: 200, responseBody: JSON.stringify({ data, error: null }) };
  });
  service = new AuthService();
  Object.assign(app.state, {
    authService: service,
    appSync: { signedOut: async () => {} },
    getMainWindow: () => ({ isDestroyed: () => false, webContents: { send: (channel, payload) => channel === 'auth:state-changed' && useAuthStore.getState().handleAuthStateChanged(structuredClone(payload)) } }),
  });
  registerAuthHandlers();
  await signIn('first');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const shown = () => {
  const { user, profile: held, isAuthenticated, authMode, isTeamMember } = useAuthStore.getState();
  return { user: user?.id ?? null, profile: held?.id ?? null, isAuthenticated, authMode, isTeamMember };
};
const NOBODY = { user: null, profile: null, isAuthenticated: false, authMode: null, isTeamMember: false };
const SECOND = { user: 'second', profile: 'second', isAuthenticated: true, authMode: 'authenticated', isTeamMember: true };

const ways = [['Sign out', () => useAuthStore.getState().signOut()], ['Switch account', switchAccount]];

it.each(ways)('%s leaves nobody signed in, in the app and in the window', async (_name, signOut) => {
  expect(shown()).toMatchObject({ user: 'first' });
  await signOut();
  expect(service.getAuthState().user).toBeNull();
  expect(shown()).toEqual(NOBODY);
});

it.each(ways)('%s shows the account that signed in on the website while the server was slow', async (_name, signOut) => {
  let answer;
  account.deleteSession.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const done = signOut();
  await vi.waitFor(() => expect(account.deleteSession).toHaveBeenCalled());
  await signIn('second');
  answer({});
  await done;
  expect(service.getAuthState().user?.id).toBe('second');
  expect(shown()).toEqual(SECOND);
});
