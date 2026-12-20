// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSecureStore, type FakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

interface HelperCall {
  readonly file: string;
  readonly mode: string | undefined;
  readonly window: string | undefined;
  readonly message: string | undefined;
  readonly iid: string | undefined;
}

const env = vi.hoisted(() => ({
  dir: '',
  store: null as unknown,
  release: '10.0.22631',
  /** What the helper prints for `check` and for `auth`; an Error makes the run itself fail. */
  check: 'conduit-hello:Available\r\n' as string | Error,
  auth: 'conduit-hello:Verified\r\n' as string | Error,
  handle: null as Buffer | null,
  calls: [] as HelperCall[],
}));

vi.mock('electron', () => ({
  safeStorage: new Proxy({}, { get: (_t, k) => (env.store as Record<string | symbol, unknown>)[k] }),
  BrowserWindow: {
    getFocusedWindow: () => (env.handle === null ? null : { getNativeWindowHandle: () => env.handle }),
    getAllWindows: () => [],
  },
}));
vi.mock('../../env-config.js', () => ({ getDataDir: () => env.dir }));
vi.mock('node:os', async (orig) => {
  const real = await orig<typeof import('node:os')>();
  return { ...real, default: { ...real, release: () => env.release } };
});
// The Windows Hello helper: answers by the mode it is run in, and records what it was given.
vi.mock('node:child_process', () => ({
  execFile: (file: string, _args: string[], opts: { env: Record<string, string | undefined> }, cb: (err: Error | null, out?: { stdout: string; stderr: string }) => void) => {
    const e = opts.env;
    env.calls.push({ file, mode: e.CONDUIT_HELLO_MODE, window: e.CONDUIT_HELLO_WINDOW, message: e.CONDUIT_HELLO_MESSAGE, iid: e.CONDUIT_HELLO_IID });
    const answer = e.CONDUIT_HELLO_MODE === 'check' ? env.check : env.auth;
    if (answer instanceof Error) cb(answer);
    else cb(null, { stdout: answer, stderr: '' });
  },
}));

const realPlatform = process.platform;
Object.defineProperty(process, 'platform', { value: 'win32' });
const { getBiometricService } = await import('../biometric.js');
const { biometricFilePath } = await import('../biometric-keys.js');
const { BiometricCancelledError } = await import('../biometric-gate.js');

let store: FakeSecureStore;
const entry = (key: string) => biometricFilePath(path.join(env.dir, 'biometric'), key);
const prompts = () => env.calls.filter((c) => c.mode === 'auth');

function handle(value: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(value);
  return b;
}

beforeEach(() => {
  env.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-hello-'));
  store = fakeSecureStore();
  env.store = store;
  env.release = '10.0.22631';
  env.check = 'conduit-hello:Available\r\n';
  env.auth = 'conduit-hello:Verified\r\n';
  env.handle = handle(0x20abcn);
  env.calls = [];
});

afterAll(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform });
});

describe('Windows Hello opens vaults like Touch ID', () => {
  it('is offered where Windows Hello is set up and the OS store can encrypt', async () => {
    expect(await getBiometricService().isAvailable()).toBe(true);
    expect(env.calls.map((c) => c.mode)).toEqual(['check']);
  });

  it('one prompt gives back the stored password of every vault named', async () => {
    const bio = getBiometricService();
    await bio.storePassword('vault-a', 'Fake-Master-Pw-1');
    await bio.storePassword('vault-b', 'Fake-Master-Pw-2');
    const got = await bio.retrievePasswords(['vault-a', 'vault-b', 'vault-none'], 'Unlock your trusted Conduit vaults');
    expect([...got]).toEqual([
      ['vault-a', 'Fake-Master-Pw-1'],
      ['vault-b', 'Fake-Master-Pw-2'],
    ]);
    expect(prompts()).toEqual([
      {
        file: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
        mode: 'auth',
        window: '133820',
        message: 'Unlock your trusted Conduit vaults',
        iid: 'fd596ffd-2318-558f-9dbe-d21df43764a5',
      },
    ]);
  });

  it('keeps the master password sealed by the OS store, never in the clear', async () => {
    await getBiometricService().storePassword('vault-a', 'Fake-Master-Pw-1');
    expect(fs.readFileSync(entry('vault-a'), 'latin1')).not.toContain('Fake-Master-Pw-1');
  });

  it('a cancelled prompt opens nothing', async () => {
    const bio = getBiometricService();
    await bio.storePassword('vault-a', 'Fake-Master-Pw-1');
    store.opens = 0;
    env.auth = 'conduit-hello:Canceled\r\n';
    await expect(bio.retrievePasswords(['vault-a'], 'unlock')).rejects.toThrow(BiometricCancelledError);
    expect(store.opens).toBe(0);
  });

  it('a prompt Windows could not finish opens nothing and says why', async () => {
    const bio = getBiometricService();
    await bio.storePassword('vault-a', 'Fake-Master-Pw-1');
    store.opens = 0;
    env.auth = 'conduit-hello:RetriesExhausted\r\n';
    await expect(bio.retrievePassword('vault-a', 'unlock')).rejects.toThrow('Too many tries. Unlock with your master password.');
    env.auth = new Error('spawn powershell.exe ENOENT');
    await expect(bio.retrievePassword('vault-a', 'unlock')).rejects.toThrow("Windows Hello didn't work. Unlock with your master password.");
    expect(store.opens).toBe(0);
  });

  it('with no Conduit window to show over it asks nothing', async () => {
    const bio = getBiometricService();
    await bio.storePassword('vault-a', 'Fake-Master-Pw-1');
    env.handle = null;
    await expect(bio.retrievePasswords(['vault-a'], 'unlock')).rejects.toThrow('Open the Conduit window to use Windows Hello.');
    expect(prompts()).toEqual([]);
  });

  it('confirms the person only on a verified prompt', async () => {
    const bio = getBiometricService();
    expect(await bio.authenticate('Turn on automatic unlock for Conduit')).toBe(true);
    env.auth = 'conduit-hello:Canceled\r\n';
    expect(await bio.authenticate('Turn on automatic unlock for Conduit')).toBe(false);
    env.auth = new Error('timed out');
    expect(await bio.authenticate('Turn on automatic unlock for Conduit')).toBe(false);
  });
});

describe('where Windows Hello is not offered', () => {
  it('an entry left on Windows older than build 22000 is never asked for, and says why', async () => {
    const bio = getBiometricService();
    await bio.storePassword('vault-a', 'Fake-Master-Pw-1');
    env.release = '10.0.19045';
    await expect(bio.retrievePasswords(['vault-a'], 'unlock')).rejects.toThrow('Windows Hello needs Windows 11. Unlock with your master password.');
    expect(prompts()).toEqual([]);
  });

  it('Windows older than build 22000 never asks', async () => {
    env.release = '10.0.19045';
    expect(await getBiometricService().isAvailable()).toBe(false);
    expect(env.calls).toEqual([]);
  });

  it('Windows says it is not set up for this person', async () => {
    env.check = 'conduit-hello:NotConfiguredForUser\r\n';
    expect(await getBiometricService().isAvailable()).toBe(false);
  });

  it('the helper could not run', async () => {
    env.check = new Error('spawn powershell.exe ENOENT');
    expect(await getBiometricService().isAvailable()).toBe(false);
  });

  it('the OS store cannot encrypt', async () => {
    store.available = false;
    expect(await getBiometricService().isAvailable()).toBe(false);
    expect(env.calls).toEqual([]);
  });
});
