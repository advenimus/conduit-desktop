// @vitest-environment node
// A new device gets the team identity key only after the approving user types the code the new
// device shows: the code comes from the new device's own temporary key and the request id.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSecureStore, type FakeSecureStore } from '../../services/secure-store/__tests__/fake-secure-store.js';
import { FakeKeysDb } from '../../services/vault/__tests__/team-keys-fake-db.js';

const env = vi.hoisted(() => ({ dir: '', store: null as unknown, db: null as unknown }));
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
        getAuthState: () => ({ isAuthenticated: true, user: { id: 'user-1' } }),
        getDb: () => (env.db as FakeKeysDb).db(),
      },
    }),
  },
}));

const { registerTeamCryptoHandlers, DEVICE_AUTH_CODE_MISMATCH_MESSAGE, DEVICE_AUTH_CODE_REQUIRED_MESSAGE } = await import('../team-crypto.js');
const { generateIdentityKeyPair, loadPrivateKey, storePrivateKey } = await import('../../services/vault/team-crypto.js');
registerTeamCryptoHandlers();

const call = (channel: string, args?: unknown) => handlers.get(channel)!(null, args);
const identity = generateIdentityKeyPair();
let server: FakeKeysDb;

beforeEach(async () => {
  env.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'device-auth-'));
  env.store = fakeSecureStore();
  server = new FakeKeysDb();
  env.db = server;
});

/** The new device asks; then this computer (the one with the key) is the approver. */
async function newDeviceAsks(): Promise<{ requestId: string; code: string }> {
  const asked = (await call('device_auth_request')) as { requestId: string; code: string };
  await storePrivateKey(identity.privateDer, 'user-1');
  return asked;
}

const approvals = () => server.writes.filter((w) => w.table === 'device_auth_requests' && w.op === 'update');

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

  it('hands the identity key to the new device when the typed code matches', async () => {
    const { requestId, code } = await newDeviceAsks();
    await call('device_auth_approve', { requestId, code: code.toLowerCase().replace(/ /g, '') });
    expect(approvals()).toHaveLength(1);
    fs.rmSync(path.join(env.dir, 'conduit-identity-key-user-1.enc'));
    expect(await call('device_auth_check', { requestId })).toEqual({ status: 'approved' });
    expect(await loadPrivateKey('user-1')).toEqual(identity.privateDer);
  });
});
