// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { account, envConfig, nodeAppwrite } from './appwrite-mocks.js';

const showMessageBox = vi.fn();

vi.mock('node-appwrite', () => nodeAppwrite());
vi.mock('electron', () => ({ app: {}, net: {}, safeStorage: {}, dialog: { showMessageBox } }));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}) }));
vi.mock('../../env-config.js', () => envConfig());
vi.mock('../../state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));

const { AuthService } = await import('../auth-service.js');

function appwriteUser(id: string) {
  return { $id: id, email: `${id}@example.com`, emailVerification: true, registration: '2026-01-01T00:00:00.000Z', mfa: true };
}

let current = appwriteUser('owner');
const signedInAs = (svc: InstanceType<typeof AuthService>) => svc.getAuthState().user?.id ?? null;
const liveSecret = (svc: InstanceType<typeof AuthService>) => svc.getRealtimeOptions()?.sessionSecret ?? null;

async function signedInOwner() {
  const svc = new AuthService();
  const state = svc.beginSignIn();
  current = appwriteUser('owner');
  await svc.handleDeepLinkSession('owner', 'owner-secret', state);
  expect(signedInAs(svc)).toBe('owner');
  return svc;
}

beforeEach(() => {
  showMessageBox.mockReset();
  account.get.mockImplementation(async () => current);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('a sign-in handed over by a conduit:// link', () => {
  it('right after this app opened the sign-in page, it is taken without asking', async () => {
    await signedInOwner();
    expect(showMessageBox).not.toHaveBeenCalled();
  });

  it('with no sign-in pending, the signed-in account stays until the user agrees', async () => {
    const svc = await signedInOwner();
    current = appwriteUser('stranger');
    let secretWhileAsking: string | null = null;
    showMessageBox.mockImplementation(async () => {
      secretWhileAsking = liveSecret(svc);
      return { response: 1 };
    });

    await svc.handleDeepLinkSession('stranger', 'stranger-secret');

    expect(showMessageBox).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(showMessageBox.mock.calls[0])).toContain('stranger@example.com');
    expect(secretWhileAsking).toBe('owner-secret');
    expect(signedInAs(svc)).toBe('owner');
    expect(liveSecret(svc)).toBe('owner-secret');
  });

  it('the user agreeing switches the account', async () => {
    const svc = await signedInOwner();
    current = appwriteUser('second');
    showMessageBox.mockResolvedValue({ response: 0 });

    await svc.handleDeepLinkSession('second', 'second-secret');

    expect(signedInAs(svc)).toBe('second');
    expect(liveSecret(svc)).toBe('second-secret');
  });

  it('a link with a state this app never gave out is refused without asking', async () => {
    const svc = await signedInOwner();
    svc.beginSignIn();
    current = appwriteUser('stranger');

    await svc.handleDeepLinkSession('stranger', 'stranger-secret', 'forged-state');

    expect(showMessageBox).not.toHaveBeenCalled();
    expect(signedInAs(svc)).toBe('owner');
  });

  it('a link echoing the state of the sign-in this app opened is taken', async () => {
    const svc = new AuthService();
    const state = svc.beginSignIn();
    current = appwriteUser('owner');

    await svc.handleDeepLinkSession('owner', 'owner-secret', state);

    expect(showMessageBox).not.toHaveBeenCalled();
    expect(signedInAs(svc)).toBe('owner');
  });

  it('a link without a state is asked about, even right after this app opened the sign-in page', async () => {
    const svc = new AuthService();
    svc.beginSignIn();
    current = appwriteUser('stranger');
    showMessageBox.mockResolvedValue({ response: 1 });

    await svc.handleDeepLinkSession('stranger', 'stranger-secret');

    expect(showMessageBox).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(showMessageBox.mock.calls[0])).toContain('stranger@example.com');
    expect(signedInAs(svc)).toBe(null);
    expect(liveSecret(svc)).toBe(null);
  });

  it('a session for another account than the link names is refused', async () => {
    const svc = new AuthService();
    svc.beginSignIn();
    current = appwriteUser('someone-else');

    await svc.handleDeepLinkSession('owner', 'owner-secret');

    expect(signedInAs(svc)).toBe(null);
    expect(liveSecret(svc)).toBe(null);
  });
});
