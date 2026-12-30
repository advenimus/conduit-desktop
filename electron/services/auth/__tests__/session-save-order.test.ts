// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { envConfig, nodeAppwrite } from './appwrite-mocks.js';
import { KEY_CHECK_TEXT } from '../../secure-store/key-store.js';
import { fakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

const env = vi.hoisted(() => ({ dir: '', release: null as null | (() => void) }));
const store = fakeSecureStore();
const slowStore = {
  ...store,
  isAsyncEncryptionAvailable: () => store.isAsyncEncryptionAvailable(),
  decryptStringAsync: (b: Buffer) => store.decryptStringAsync(b),
  // Sealing waits until the test lets it finish, the way a Keychain prompt would.
  encryptStringAsync: (plain: string) => plain === KEY_CHECK_TEXT ? store.encryptStringAsync(plain) : new Promise<Buffer>((resolve) => {
    env.release = () => void store.encryptStringAsync(plain).then(resolve);
  }),
};

vi.mock('node-appwrite', () => nodeAppwrite());
vi.mock('electron', () => ({ app: {}, net: {}, safeStorage: new Proxy({}, { get: (_t, k) => (slowStore as Record<string | symbol, unknown>)[k] }) }));
vi.mock('../../../ipc/settings.js', () => ({ readSettings: () => ({}) }));
vi.mock('../../env-config.js', () => ({ ...envConfig(), getDataDir: () => env.dir }));
vi.mock('../../state.js', () => ({ AppState: { getInstance: () => ({ getMainWindow: () => null }) } }));

env.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-save-'));
const { AuthService } = await import('../auth-service.js');

interface Inside {
  persistSession(saved: unknown): Promise<void>;
  deletePersistedSession(): void;
  loadPersistedSession(): Promise<unknown>;
}

const SAVED = { session_secret: 'Fake-Session-Secret-9', expire: null, user: { id: 'user-1', email: 'a@example.test', email_confirmed_at: null, created_at: '' } };
const sessionFile = () => path.join(env.dir, 'conduit-auth-session.enc');

describe('saving the sign-in session', () => {
  it('lands once sealed and reads back', async () => {
    const inside = new AuthService() as unknown as Inside;
    const saving = inside.persistSession(SAVED);
    await vi.waitFor(() => expect(env.release).not.toBeNull());
    env.release?.();
    await saving;
    expect(await inside.loadPersistedSession()).toEqual(SAVED);
    inside.deletePersistedSession();
    env.release = null;
  });

  it('a sign-out while the session is still being sealed leaves nothing saved', async () => {
    const inside = new AuthService() as unknown as Inside;
    const saving = inside.persistSession(SAVED);
    await vi.waitFor(() => expect(env.release).not.toBeNull());
    inside.deletePersistedSession();
    env.release?.();
    await saving;
    expect(fs.existsSync(sessionFile())).toBe(false);
    expect(await inside.loadPersistedSession()).toBeNull();
  });
});
