// @vitest-environment node
// A new device gets the team identity key only after the approving user types the code the new
// device shows, and keeps it only after its user compared the safety number.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSecureStore, type FakeSecureStore } from '../../services/secure-store/__tests__/fake-secure-store.js';
import { FakeKeysDb } from '../../services/vault/__tests__/team-keys-fake-db.js';

const env = vi.hoisted(() => ({ dir: '', store: null as unknown, db: null as unknown, user: 'user-1' }));
const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  safeStorage: new Proxy({}, { get: (_t, k) => (env.store as Record<string | symbol, unknown>)[k] }),
}));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => env.dir }));
vi.mock('../../services/state.js', () => ({
  AppState: {
    getInstance: () => ({
      authService: {
        getAuthState: () => ({ isAuthenticated: true, user: { id: env.user } }),
        getDb: () => (env.db as FakeKeysDb).db(),
      },
    }),
  },
}));

const { registerTeamCryptoHandlers, DEVICE_AUTH_CODE_MISMATCH_MESSAGE, DEVICE_AUTH_CODE_REQUIRED_MESSAGE, DEVICE_AUTH_ANSWERED_MESSAGE, DEVICE_AUTH_OTHER_REQUEST_MESSAGE, DEVICE_AUTH_RAN_OUT_MESSAGE } = await import('../team-crypto.js');
const { generateIdentityKeyPair, loadPrivateKey, storePrivateKey } = await import('../../services/vault/team-crypto.js');
const { deviceAuthCode, identityFingerprint } = await import('../../services/vault/identity-codes.js');
registerTeamCryptoHandlers();

const call = (channel: string, args?: unknown) => handlers.get(channel)!(null, args);
const identity = generateIdentityKeyPair();
let server: FakeKeysDb;

beforeEach(async () => {
  env.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'device-auth-'));
  env.store = fakeSecureStore();
  env.user = 'user-1';
  server = new FakeKeysDb();
  env.db = server;
});

/** The new device asks; then this computer (the one with the key) is the approver. */
async function newDeviceAsks(): Promise<{ requestId: string; code: string }> {
  const asked = (await call('device_auth_request')) as { requestId: string; code: string };
  await storePrivateKey(identity.privateDer, 'user-1');
  return asked;
}

/** The approving computer looks for requests, as the app does every half minute. */
async function look(): Promise<Array<{ id: string; remaining_ms: number }>> {
  for (const r of server.rows('device_auth_requests')) {
    r.requesting_device_id = 'the-new-device';
    r.expires_at ??= '2099-01-01T00:00:00.000Z';
  }
  return (await call('device_auth_list_pending')) as Array<{ id: string; remaining_ms: number }>;
}

const approvals = () => server.writes.filter((w) => w.table === 'device_auth_requests' && w.op === 'update');

describe('asking from a new device', () => {
  it('names its own request, and shows the code of that request and its own key', async () => {
    const { requestId, code } = await newDeviceAsks();
    const [sent] = server.inserts('device_auth_requests');
    expect(sent.id).toBe(requestId);
    expect(requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(code).toBe(deviceAuthCode(requestId, sent.requesting_public_key_b64 as string));
    expect((await newDeviceAsks()).requestId).not.toBe(requestId);
  });

  it('stops, showing no code, when the server answers with another request', async () => {
    server.answerAs = (row) => ({ ...row, id: '00000000-0000-4000-8000-000000000000' });
    await expect(call('device_auth_request')).rejects.toThrow(DEVICE_AUTH_OTHER_REQUEST_MESSAGE);
  });
});

describe('making a team key', () => {
  it('is refused, sending nothing, while the saved one waits for the key store', async () => {
    await storePrivateKey(identity.privateDer, 'user-1');
    (env.store as FakeSecureStore).noKeyThisStart = true;
    expect(await call('identity_key_exists')).toBe(false);
    await expect(call('identity_key_generate')).rejects.toThrow('Quit Conduit and open it again');
    expect(server.writes).toEqual([]);
    (env.store as FakeSecureStore).noKeyThisStart = false;
    expect(await loadPrivateKey('user-1')).toEqual(identity.privateDer);
  });
});

describe('approving a new device', () => {
  it('shows a 12-letter code on the new device', async () => {
    const { code } = await newDeviceAsks();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}( [0-9A-HJKMNP-TV-Z]{4}){2}$/);
  });

  it('is refused without the code, and with a code that does not match, sending nothing', async () => {
    const { requestId } = await newDeviceAsks();
    await expect(call('device_auth_approve', { requestId })).rejects.toThrow(DEVICE_AUTH_CODE_REQUIRED_MESSAGE);
    await expect(call('device_auth_approve', { requestId, code: 'AAAA BBBB CCCC' })).rejects.toThrow(DEVICE_AUTH_CODE_MISMATCH_MESSAGE);
    expect(approvals()).toEqual([]);
  });

  it("is refused when the request's key is not the new device's key, even with the new device's code", async () => {
    const { requestId, code } = await newDeviceAsks();
    server.rows('device_auth_requests')[0].requesting_public_key_b64 = generateIdentityKeyPair().publicDer.toString('base64');
    await expect(call('device_auth_approve', { requestId, code })).rejects.toThrow(DEVICE_AUTH_CODE_MISMATCH_MESSAGE);
    expect(approvals()).toEqual([]);
  });

  it('says so when a request to deny was already answered, instead of "denied"', async () => {
    const { requestId } = await newDeviceAsks();
    await call('device_auth_deny', { requestId });
    expect(server.rows('device_auth_requests')).toMatchObject([{ status: 'denied' }]);
    server.rows('device_auth_requests')[0].status = 'approved';
    await expect(call('device_auth_deny', { requestId })).rejects.toThrow('This request was already answered.');
  });

  it('says so when a request to approve was already answered, also while the code was being checked', async () => {
    const { requestId, code } = await newDeviceAsks();
    const request = server.rows('device_auth_requests')[0];
    request.status = 'denied';
    await expect(call('device_auth_approve', { requestId, code })).rejects.toThrow(DEVICE_AUTH_ANSWERED_MESSAGE);

    request.status = 'pending';
    server.beforeWrite = () => { request.status = 'denied'; };
    await expect(call('device_auth_approve', { requestId, code })).rejects.toThrow(DEVICE_AUTH_ANSWERED_MESSAGE);
    expect(request).toMatchObject({ status: 'denied' });
    expect(request.encrypted_private_key_b64).toBeUndefined();
  });

  it('does not call a request answered when the server cannot be reached', async () => {
    const { requestId, code } = await newDeviceAsks();
    server.failure = { code: 'NETWORK', message: 'fetch failed' };
    await expect(call('device_auth_approve', { requestId, code })).rejects.toThrow('Failed to approve request: fetch failed');
    await expect(call('device_auth_deny', { requestId })).rejects.toThrow('Failed to deny request: fetch failed');
  });

  it('hands the identity key to the new device when the typed code matches', async () => {
    const { requestId, code } = await newDeviceAsks();
    await call('device_auth_approve', { requestId, code: code.toLowerCase().replace(/ /g, '') });
    expect(approvals()).toHaveLength(1);
  });
});

describe('the safety number of the key a new device received', () => {
  const keyFile = () => path.join(env.dir, 'conduit-identity-key-user-1.enc');
  const registered = () => server.inserts('user_public_keys');

  /** The key was approved; from here on this computer is the new device again, with no key. */
  async function received(): Promise<string> {
    const { requestId, code } = await newDeviceAsks();
    await call('device_auth_approve', { requestId, code });
    fs.rmSync(keyFile());
    expect(await call('device_auth_check', { requestId })).toEqual({ status: 'approved', fingerprint: identityFingerprint(identity.publicDer) });
    return requestId;
  }

  it('is asked about before the key is stored or registered, however often the app checks', async () => {
    const requestId = await received();
    expect(await call('device_auth_check', { requestId })).toMatchObject({ status: 'approved' });
    expect(fs.existsSync(keyFile())).toBe(false);
    expect(await loadPrivateKey('user-1')).toBeNull();
    expect(registered()).toEqual([]);
  });

  it('is given to every check that was under way when the key arrived', async () => {
    const { requestId, code } = await newDeviceAsks();
    await call('device_auth_approve', { requestId, code });
    const approved = { status: 'approved', fingerprint: identityFingerprint(identity.publicDer) };
    expect(await Promise.all([call('device_auth_check', { requestId }), call('device_auth_check', { requestId })])).toEqual([approved, approved]);
  });

  it('stores and registers the key after a yes', async () => {
    const requestId = await received();
    await call('device_auth_confirm', { requestId, matches: true });
    expect(await loadPrivateKey('user-1')).toEqual(identity.privateDer);
    expect(registered()).toMatchObject([{ user_id: 'user-1', public_key_b64: identity.publicDer.toString('base64'), is_active: true }]);
  });

  it.each([false, undefined, 'yes'])('throws the key away after any other answer (%s)', async (matches) => {
    const requestId = await received();
    await call('device_auth_confirm', { requestId, matches });
    expect(await loadPrivateKey('user-1')).toBeNull();
    expect(registered()).toEqual([]);
    expect(await call('device_auth_confirm', { requestId, matches: true })).toEqual({ status: 'expired' });
    expect(await loadPrivateKey('user-1')).toBeNull();
  });

  it('can be answered again when this device could not be registered', async () => {
    const requestId = await received();
    server.failure = { code: 'NETWORK', message: 'fetch failed' };
    await expect(call('device_auth_confirm', { requestId, matches: true })).rejects.toThrow('Failed to register device: fetch failed');
    expect(await loadPrivateKey('user-1')).toBeNull();
    server.failure = null;
    await call('device_auth_confirm', { requestId, matches: true });
    expect(await loadPrivateKey('user-1')).toEqual(identity.privateDer);
  });

  it('can be answered for ten minutes, by the account that asked', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
      const requestId = await received();
      env.user = 'user-2';
      expect(await call('device_auth_confirm', { requestId, matches: true })).toEqual({ status: 'expired' });
      env.user = 'user-1';
      vi.advanceTimersByTime(10 * 60_000);
      expect(await call('device_auth_confirm', { requestId, matches: true })).toEqual({ status: 'expired' });
      expect(registered()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a request that runs out', () => {
  const LIFE_MS = 10 * 60_000;
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] }));
  afterEach(() => void vi.useRealTimers());

  it('can be approved for ten minutes from when this computer first saw it, whatever end the server gives it', async () => {
    const { requestId, code } = await newDeviceAsks();
    expect(await look()).toMatchObject([{ id: requestId, remaining_ms: LIFE_MS }]);
    vi.advanceTimersByTime(LIFE_MS - 1);
    expect(await look()).toMatchObject([{ id: requestId, remaining_ms: 1 }]);
    vi.advanceTimersByTime(1);
    expect(await look()).toEqual([]);
    await expect(call('device_auth_approve', { requestId, code })).rejects.toThrow(DEVICE_AUTH_RAN_OUT_MESSAGE);
    expect(DEVICE_AUTH_RAN_OUT_MESSAGE).toBe('This request ran out. Ask again on the new device.');
    expect(approvals()).toEqual([]);
  });

  it('is shown on a computer whose clock runs ahead', async () => {
    const { requestId } = await newDeviceAsks();
    server.rows('device_auth_requests')[0].expires_at = new Date(Date.now() + LIFE_MS).toISOString();
    vi.setSystemTime(Date.now() + 15 * 60_000);
    expect(await look()).toMatchObject([{ id: requestId, remaining_ms: LIFE_MS }]);
  });

  it('has run out on the new device when the server no longer shows it', async () => {
    const { requestId } = await newDeviceAsks();
    server.rows('device_auth_requests').splice(0);
    expect(await call('device_auth_check', { requestId })).toEqual({ status: 'expired' });
  });

  it.each(['device_auth_approve', 'device_auth_deny'])('is not called answered by %s, before or while it is sent', async (channel) => {
    const { requestId, code } = await newDeviceAsks();
    const [request] = server.rows('device_auth_requests');
    // The server shows a request that ran out to nobody.
    const runOut = () => void server.rows('device_auth_requests').splice(0);
    server.beforeWrite = runOut;
    await expect(call(channel, { requestId, code })).rejects.toThrow(DEVICE_AUTH_RAN_OUT_MESSAGE);
    await expect(call(channel, { requestId, code })).rejects.toThrow(DEVICE_AUTH_RAN_OUT_MESSAGE);
    expect(request).toMatchObject({ status: 'pending' });
  });

  it.each(['device_auth_approve', 'device_auth_deny'])('is called neither by %s when the server cannot say', async (channel) => {
    const { requestId, code } = await newDeviceAsks();
    server.beforeWrite = () => {
      server.rows('device_auth_requests').splice(0);
      queueMicrotask(() => { server.failure = { code: 'NETWORK', message: 'fetch failed' }; });
    };
    await expect(call(channel, { requestId, code })).rejects.toThrow('fetch failed');
  });

  it('is still approved within that time', async () => {
    const { requestId, code } = await newDeviceAsks();
    await look();
    vi.advanceTimersByTime(LIFE_MS - 1);
    await call('device_auth_approve', { requestId, code });
    expect(approvals()).toHaveLength(1);
  });

  it('says so on the new device after ten minutes, also when it was approved late or the server cannot be reached', async () => {
    const { requestId, code } = await newDeviceAsks();
    expect(await call('device_auth_check', { requestId })).toEqual({ status: 'pending' });
    vi.advanceTimersByTime(LIFE_MS);
    await call('device_auth_approve', { requestId, code });
    expect(await call('device_auth_check', { requestId })).toEqual({ status: 'expired' });
    server.failure = { code: 'NETWORK', message: 'fetch failed' };
    expect(await call('device_auth_check', { requestId })).toEqual({ status: 'expired' });
  });

  it('ends on the new device when the answer cannot be opened', async () => {
    const { requestId } = await newDeviceAsks();
    Object.assign(server.rows('device_auth_requests')[0], { status: 'approved', encrypted_private_key_b64: 'AAAA', ephemeral_public_key_b64: 'AAAA' });
    expect(await call('device_auth_check', { requestId })).toEqual({ status: 'failed' });
  });
});
