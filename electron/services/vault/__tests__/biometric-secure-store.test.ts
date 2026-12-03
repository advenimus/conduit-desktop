// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSecureStore, type FakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

const env = vi.hoisted(() => ({ dir: '', store: null as unknown, helper: 'success' }));
vi.mock('electron', () => ({ safeStorage: new Proxy({}, { get: (_t, k) => (env.store as Record<string | symbol, unknown>)[k] }) }));
vi.mock('../../env-config.js', () => ({ getDataDir: () => env.dir }));
// The Touch ID helper: `check` says it is available, `auth` answers as the test sets.
vi.mock('node:child_process', () => ({
  execFile: (_bin: string, args: string[], _opts: unknown, cb: (err: null, out: { stdout: string; stderr: string }) => void) =>
    cb(null, { stdout: args[0] === 'check' ? 'available\n' : `${env.helper}\n`, stderr: '' }),
}));

const realPlatform = process.platform;
Object.defineProperty(process, 'platform', { value: 'darwin' });
const { getBiometricService } = await import('../biometric.js');
const { biometricFilePath } = await import('../biometric-keys.js');

let store: FakeSecureStore;
const entry = (key: string) => biometricFilePath(path.join(env.dir, 'biometric'), key);

beforeEach(() => {
  env.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'biometric-'));
  fs.writeFileSync(path.join(env.dir, 'conduit-auth'), '');
  store = fakeSecureStore();
  env.store = store;
  env.helper = 'success';
});

afterAll(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform });
});

describe('Touch ID unlock keeps the master password in the OS secure store', () => {
  it('seals the password and gives it back after Touch ID', async () => {
    const bio = getBiometricService();
    expect(await bio.isAvailable()).toBe(true);
    await bio.storePassword('vault-a', 'Fake-Master-Pw-1');
    expect(fs.readFileSync(entry('vault-a'), 'latin1')).not.toContain('Fake-Master-Pw-1');
    expect(await bio.retrievePassword('vault-a', 'unlock')).toBe('Fake-Master-Pw-1');
  });

  it('gives back a password sealed by an earlier version of the app and leaves the file as it was', async () => {
    fs.mkdirSync(path.join(env.dir, 'biometric'), { recursive: true });
    fs.writeFileSync(entry('vault-a'), await store.encryptStringAsync('Fake-Master-Pw-1'));
    const before = fs.readFileSync(entry('vault-a'));
    expect(await getBiometricService().retrievePassword('vault-a', 'unlock')).toBe('Fake-Master-Pw-1');
    expect(fs.readFileSync(entry('vault-a'))).toEqual(before);
  });

  it('seals the password again when the OS store moves to a new key', async () => {
    const bio = getBiometricService();
    await bio.storePassword('vault-a', 'Fake-Master-Pw-1');
    store.rotate();
    expect(await bio.retrievePassword('vault-a', 'unlock')).toBe('Fake-Master-Pw-1');
    expect(fs.readFileSync(entry('vault-a'), 'latin1').startsWith('k2:')).toBe(true);
  });

  it('opens nothing when Touch ID is cancelled', async () => {
    const bio = getBiometricService();
    await bio.storePassword('vault-a', 'Fake-Master-Pw-1');
    store.opens = 0;
    env.helper = 'cancelled';
    await expect(bio.retrievePassword('vault-a', 'unlock')).rejects.toThrow('Authentication was cancelled');
    expect(store.opens).toBe(0);
  });

  it('is not offered, and stores nothing, where the OS store cannot encrypt', async () => {
    store.available = false;
    const bio = getBiometricService();
    expect(await bio.isAvailable()).toBe(false);
    await expect(bio.storePassword('vault-a', 'Fake-Master-Pw-1')).rejects.toThrow('Encryption is not available on this system');
    expect(fs.existsSync(entry('vault-a'))).toBe(false);
  });

  it('forgets a stored password the OS store cannot open, so the password can be typed', async () => {
    const bio = getBiometricService();
    await bio.storePassword('vault-a', 'Fake-Master-Pw-1');
    store.decryptFails = true;
    await expect(bio.retrievePassword('vault-a', 'unlock')).rejects.toThrow('Stored biometric credential is corrupted');
    expect(bio.isEnabledForVault('vault-a')).toBe(false);
  });
});
