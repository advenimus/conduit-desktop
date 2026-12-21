// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silenceConsole } from '../../../ipc/__tests__/sync-fakes.js';
import { AUTO_UNLOCK_SUFFIX, createAutoUnlockStore, type AutoUnlockStoreDeps } from '../auto-unlock-store.js';
import { fakeSecureStore, type FakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';
import { vaultLineageToKey } from '../biometric-keys.js';

let root: string;
let safe: FakeSecureStore;
let excluded: string[];

function deps(over: Partial<AutoUnlockStoreDeps> = {}): AutoUnlockStoreDeps {
  return {
    secureStore: safe,
    platform: 'darwin',
    env: {},
    dataDir: () => path.join(root, 'conduit', 'conduit-dev'),
    excludeFromBackup: async (d) => {
      excluded.push(d);
    },
    now: () => 1_000,
    ...over,
  };
}

function entryFile(lineageId: string): string {
  return path.join(root, 'conduit', 'conduit-dev', 'auto-unlock', `${vaultLineageToKey(lineageId)}${AUTO_UNLOCK_SUFFIX}`);
}

type FsCall = { readonly name: string; readonly args: unknown[] };

/** The real fs, with every call recorded and any method replaceable. */
function recordingFs(over: Record<string, (...args: never[]) => unknown> = {}) {
  const calls: FsCall[] = [];
  const proxy = new Proxy(fs, {
    get(target, prop) {
      const name = String(prop);
      const real = (over[name] ?? Reflect.get(target, prop)) as unknown;
      if (typeof real !== 'function') return real;
      return (...args: unknown[]) => {
        calls.push({ name, args });
        return (real as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { fs: proxy, calls, names: () => calls.map((c) => c.name) };
}

beforeEach(() => {
  silenceConsole();
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-unlock-'));
  safe = fakeSecureStore();
  excluded = [];
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('secret store status (spec 3.2)', () => {
  it('macOS and Windows follow whether the OS store can encrypt', async () => {
    expect(await createAutoUnlockStore(deps()).status()).toMatchObject({ usable: true, backend: 'keychain', storeName: 'system keychain' });
    const win = createAutoUnlockStore(deps({ platform: 'win32', env: { LOCALAPPDATA: root } }));
    expect(await win.status()).toMatchObject({ usable: true, backend: 'dpapi', storeName: 'Windows credential store' });
    safe.available = false;
    expect(await win.status()).toMatchObject({ usable: false, reason: 'unavailable' });
  });

  it('Linux refuses basic_text and unknown and accepts the four keyrings', async () => {
    const store = createAutoUnlockStore(deps({ platform: 'linux' }));
    for (const backend of ['basic_text', 'unknown']) {
      safe.backend = backend;
      expect(await store.status()).toMatchObject({ usable: false, reason: 'weak', storeName: 'system keyring' });
    }
    for (const backend of ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6']) {
      safe.backend = backend;
      expect((await store.status()).usable).toBe(true);
    }
  });

  it('is read on every call, never cached', async () => {
    const spy = vi.spyOn(safe, 'isAsyncEncryptionAvailable');
    const store = createAutoUnlockStore(deps());
    await store.status();
    await store.status();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('Windows without LOCALAPPDATA is not usable', async () => {
    expect((await createAutoUnlockStore(deps({ platform: 'win32', env: {} })).status()).usable).toBe(false);
  });
});

describe('seal and read (spec 3.3)', () => {
  it('round-trips and binds the user id', async () => {
    const store = createAutoUnlockStore(deps());
    expect(await store.sealPassword('L1', 'user-a', 'pw-1')).toEqual({ ok: true });
    expect(await store.readPassword('L1')).toEqual({ kind: 'ok', password: 'pw-1', userId: 'user-a' });
    expect(store.hasEntry('L1')).toBe(true);
    expect(await store.readPassword('L2')).toEqual({ kind: 'missing' });
  });

  it('writes the file 0600 in a 0700 folder and excludes the folder from Time Machine once', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('L1', null, 'pw');
    await store.sealPassword('L1', null, 'pw2');
    expect(fs.statSync(entryFile('L1')).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(entryFile('L1'))).mode & 0o777).toBe(0o700);
    expect(excluded).toEqual([path.dirname(entryFile('L1'))]);
  });

  it('a failed Time Machine exclusion does not block the seal', async () => {
    const store = createAutoUnlockStore(deps({ excludeFromBackup: async () => { throw new Error('tmutil'); } }));
    expect(await store.sealPassword('L1', null, 'pw')).toEqual({ ok: true });
  });

  it('keeps the old file when the rename fails', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('L1', null, 'old');
    const failing = { ...fs, renameSync: () => { throw new Error('rename'); } } as unknown as typeof fs;
    const broken = createAutoUnlockStore(deps({ fs: failing }));
    expect(await broken.sealPassword('L1', null, 'new')).toEqual({ ok: false, reason: 'write-failed' });
    expect(await store.readPassword('L1')).toMatchObject({ kind: 'ok', password: 'old' });
    expect(fs.existsSync(`${entryFile('L1')}.tmp`)).toBe(false);
  });

  it('sealing B removes A, and removeAllExcept keeps only the named entry', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('A', null, 'a');
    await store.sealPassword('B', null, 'b');
    expect(store.hasEntry('A')).toBe(false);
    expect(store.hasEntry('B')).toBe(true);
    fs.writeFileSync(entryFile('C'), 'x');
    expect(store.removeAllExcept('B')).toBe(1);
    expect(store.hasEntry('B')).toBe(true);
    expect(store.removeAllExcept(null)).toBe(1);
    expect(store.hasEntry('B')).toBe(false);
  });

  it('several vaults keep their own saved unlock: a seal keeps the entries it is told to, and removeAllExcept keeps a list', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('A', null, 'a');
    await store.sealPassword('B', null, 'b', ['A']);
    await store.sealPassword('C', null, 'c', ['A', 'B']);
    expect((await Promise.all(['A', 'B', 'C'].map((l) => store.readPassword(l))))).toMatchObject([{ password: 'a' }, { password: 'b' }, { password: 'c' }]);
    expect(store.removeAllExcept(['A', 'C'])).toBe(1);
    expect(['A', 'B', 'C'].map((l) => store.hasEntry(l))).toEqual([true, false, true]);
    await store.sealPassword('B', null, 'b', ['C']);
    expect(['A', 'B', 'C'].map((l) => store.hasEntry(l))).toEqual([false, true, true]);
  });

  it('reads an unknown version, another lineage or another backend as unreadable and keeps the file', async () => {
    const store = createAutoUnlockStore(deps());
    const write = async (envelope: object) => fs.writeFileSync(entryFile('L1'), await safe.encryptStringAsync(JSON.stringify(envelope)));
    await store.sealPassword('L1', null, 'pw');
    await write({ v: 2, lineageId: 'L1', userId: null, backend: 'keychain', password: 'pw' });
    expect(await store.readPassword('L1')).toEqual({ kind: 'unreadable' });
    await write({ v: 1, lineageId: 'L9', userId: null, backend: 'keychain', password: 'pw' });
    expect(await store.readPassword('L1')).toEqual({ kind: 'unreadable' });
    await write({ v: 1, lineageId: 'L1', userId: null, backend: 'basic_text', password: 'pw' });
    expect(await store.readPassword('L1')).toEqual({ kind: 'unreadable' });
    expect(fs.existsSync(entryFile('L1'))).toBe(true);
  });

  it('a decrypt failure is unreadable and keeps the file', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('L1', null, 'pw');
    safe.decryptFails = true;
    expect(await store.readPassword('L1')).toEqual({ kind: 'unreadable' });
    expect(store.hasEntry('L1')).toBe(true);
  });

  it('reads an entry sealed by an earlier version of the app and leaves the file as it was', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('L1', 'user-a', 'pw-1');
    const before = fs.readFileSync(entryFile('L1'));
    expect(await createAutoUnlockStore(deps()).readPassword('L1')).toEqual({ kind: 'ok', password: 'pw-1', userId: 'user-a' });
    expect(fs.readFileSync(entryFile('L1'))).toEqual(before);
  });

  it('seals an entry again when the OS store moves to a new key', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('L1', 'user-a', 'pw-1');
    safe.rotate();
    expect(await store.readPassword('L1')).toEqual({ kind: 'ok', password: 'pw-1', userId: 'user-a' });
    expect(fs.readFileSync(entryFile('L1'), 'latin1').startsWith('k2:')).toBe(true);
    expect(fs.statSync(entryFile('L1')).mode & 0o777).toBe(0o600);
    expect(await store.readPassword('L1')).toMatchObject({ kind: 'ok', password: 'pw-1' });
  });

  it('refuses to seal when the OS store gave no key at this start, and keeps the entries sealed before', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('L1', null, 'pw');
    safe.noKeyThisStart = true;
    expect(await store.sealPassword('L2', null, 'pw')).toEqual({ ok: false, reason: 'no-key' });
    expect(store.hasEntry('L2')).toBe(false);
    safe.noKeyThisStart = false;
    expect(await store.readPassword('L1')).toMatchObject({ kind: 'ok', password: 'pw' });
  });

  it('never seals with the public key a Linux keyring that gave no key leaves, and removes only an entry that was', async () => {
    const store = createAutoUnlockStore(deps({ platform: 'linux' }));
    await store.sealPassword('L1', null, 'pw');
    safe.publicKeyThisStart = true;
    expect(await store.sealPassword('L2', null, 'pw')).toEqual({ ok: false, reason: 'no-key' });
    expect(store.hasEntry('L2')).toBe(false);
    fs.writeFileSync(entryFile('L3'), await safe.encryptStringAsync('{}'));
    expect(store.removeExposed()).toBe(1);
    expect(store.hasEntry('L3')).toBe(false);
    expect(store.hasEntry('L1')).toBe(true);
  });

  it('a re-seal under basic_text writes nothing and removes the old entry', async () => {
    const store = createAutoUnlockStore(deps({ platform: 'linux' }));
    await store.sealPassword('L1', null, 'pw');
    safe.backend = 'basic_text';
    expect(await store.sealPassword('L1', null, 'new')).toEqual({ ok: false, reason: 'weak' });
    expect(store.hasEntry('L1')).toBe(false);
  });
});

describe('location (spec 3.3)', () => {
  it('Windows keeps entries under LOCALAPPDATA, not the roaming data dir', async () => {
    const local = path.join(root, 'Local');
    const store = createAutoUnlockStore(deps({ platform: 'win32', env: { LOCALAPPDATA: local } }));
    expect(store.dir()).toBe(path.join(local, 'conduit', 'conduit-dev', 'auto-unlock'));
    await store.sealPassword('L1', null, 'pw');
    expect(fs.readdirSync(path.join(local, 'conduit', 'conduit-dev', 'auto-unlock'))).toHaveLength(1);
    expect(excluded).toEqual([]);
  });
});

describe('removal (spec 3.4)', () => {
  it('removeEntry is true only when the vault had a saved unlock', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('L1', null, 'pw');
    expect(store.removeEntry('L1')).toBe(true);
    expect(store.hasEntry('L1')).toBe(false);
    expect(store.removeEntry('L1')).toBe(false);
    expect(store.removeEntry('L2')).toBe(false);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('hasEntry is false when the disk cannot be checked', async () => {
    await createAutoUnlockStore(deps()).sealPassword('L1', null, 'pw');
    const rec = recordingFs({ existsSync: () => { throw new Error('EIO'); } });
    expect(createAutoUnlockStore(deps({ fs: rec.fs })).hasEntry('L1')).toBe(false);
  });

  it('removeAll takes saved unlocks and stray temp files, counts only saved unlocks, and leaves other files', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('A', null, 'a');
    const folder = path.dirname(entryFile('A'));
    fs.writeFileSync(`${entryFile('B')}.tmp`, 'x');
    fs.writeFileSync(path.join(folder, 'notes.txt'), 'x');
    expect(store.removeAll()).toBe(1);
    expect(fs.readdirSync(folder)).toEqual(['notes.txt']);
  });

  it('with no folder yet, removing touches no file and logs nothing', () => {
    const rec = recordingFs();
    const store = createAutoUnlockStore(deps({ fs: rec.fs }));
    expect(store.removeAll()).toBe(0);
    expect(store.removeAllExcept('L1')).toBe(0);
    expect(rec.names()).not.toContain('rmSync');
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('a folder that cannot be listed counts as empty and is logged by error name only', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('A', null, 'a');
    const rec = recordingFs({ readdirSync: () => { throw new TypeError('listing /secret/path'); } });
    expect(createAutoUnlockStore(deps({ fs: rec.fs })).removeAll()).toBe(0);
    expect(console.warn).toHaveBeenCalledWith('[auto-unlock] could not list saved unlocks', { name: 'TypeError' });
    expect(store.hasEntry('A')).toBe(true);
  });

  it('a file that cannot be removed is logged and the others still go', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('A', null, 'a');
    await store.sealPassword('B', null, 'b', ['A']);
    const rec = recordingFs({
      rmSync: (f: string, o: fs.RmOptions) => {
        if (f === entryFile('A')) throw 'busy';
        fs.rmSync(f, o);
      },
    });
    expect(createAutoUnlockStore(deps({ fs: rec.fs })).removeAll()).toBe(1);
    expect(['A', 'B'].map((l) => store.hasEntry(l))).toEqual([true, false]);
    expect(console.warn).toHaveBeenCalledWith('[auto-unlock] could not remove a saved unlock', { name: 'Error' });
  });
});

describe('envelope check (spec 3.3)', () => {
  async function writeEntry(body: string): Promise<void> {
    fs.writeFileSync(entryFile('L1'), await safe.encryptStringAsync(body));
  }
  const good = { v: 1, lineageId: 'L1', userId: null, backend: 'keychain', password: 'pw' };

  it('refuses a password or user id of the wrong type, and a body that is not an envelope, and keeps the file', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('L1', null, 'pw');
    for (const body of [{ ...good, password: 123 }, { ...good, userId: 5 }, null, 'text']) {
      vi.mocked(console.warn).mockClear();
      await writeEntry(JSON.stringify(body));
      expect(await store.readPassword('L1')).toEqual({ kind: 'unreadable' });
      expect(console.warn).toHaveBeenCalledWith('[auto-unlock] saved unlock does not match this vault or store; kept');
    }
    expect(fs.existsSync(entryFile('L1'))).toBe(true);
  });

  it('accepts a string user id and no user id', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('L1', null, 'pw');
    await writeEntry(JSON.stringify({ ...good, userId: 'user-a' }));
    expect(await store.readPassword('L1')).toEqual({ kind: 'ok', password: 'pw', userId: 'user-a' });
    await writeEntry(JSON.stringify(good));
    expect(await store.readPassword('L1')).toEqual({ kind: 'ok', password: 'pw', userId: null });
  });

  it('a body that does not decrypt or parse is logged by error name only', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('L1', null, 'pw');
    await writeEntry('{');
    expect(await store.readPassword('L1')).toEqual({ kind: 'unreadable' });
    expect(console.warn).toHaveBeenCalledWith('[auto-unlock] saved unlock could not be read; kept', { name: 'SyntaxError' });
  });
});

describe('logs never carry the password', () => {
  function logged(): string {
    return JSON.stringify([console.info, console.warn, console.error].flatMap((f) => vi.mocked(f).mock.calls));
  }

  it('a seal logs the backend, a refusal the reason, a failed write the error name', async () => {
    const store = createAutoUnlockStore(deps());
    await store.sealPassword('L1', null, 'pw-secret');
    expect(console.info).toHaveBeenCalledWith('[auto-unlock] saved unlock stored', { backend: 'keychain' });
    const full = recordingFs({ renameSync: () => { throw new Error('disk full'); } });
    await createAutoUnlockStore(deps({ fs: full.fs })).sealPassword('L1', null, 'pw-secret');
    expect(console.error).toHaveBeenCalledWith('[auto-unlock] saved unlock could not be written', { name: 'Error' });
    const linux = createAutoUnlockStore(deps({ platform: 'linux' }));
    safe.backend = 'basic_text';
    await linux.sealPassword('L1', null, 'pw-secret');
    expect(console.warn).toHaveBeenCalledWith('[auto-unlock] saved unlock refused: the secret store is not usable', { reason: 'weak', backend: 'basic_text' });
    expect(logged()).not.toContain('pw-secret');
  });

  it('a failed Time Machine exclusion is logged with its name and at most 200 characters of its message', async () => {
    await createAutoUnlockStore(deps({ excludeFromBackup: async () => { throw new RangeError('x'.repeat(300)); } })).sealPassword('L1', null, 'pw');
    expect(console.warn).toHaveBeenCalledWith('[auto-unlock] could not exclude the saved unlock folder from Time Machine', { name: 'RangeError', message: 'x'.repeat(200) });
    fs.rmSync(path.dirname(entryFile('L1')), { recursive: true });
    await createAutoUnlockStore(deps({ excludeFromBackup: async () => { throw 'tmutil'; } })).sealPassword('L1', null, 'pw');
    expect(console.warn).toHaveBeenCalledWith('[auto-unlock] could not exclude the saved unlock folder from Time Machine', { name: 'Error', message: '' });
  });
});

describe('status details (spec 3.2)', () => {
  it('names the reason and the store in full', async () => {
    expect(await createAutoUnlockStore(deps()).status()).toEqual({ usable: true, reason: 'ok', backend: 'keychain', storeName: 'system keychain' });
    expect(await createAutoUnlockStore(deps({ platform: 'win32', env: {} })).status()).toEqual({
      usable: false,
      reason: 'unavailable',
      backend: 'dpapi',
      storeName: 'Windows credential store',
    });
  });

  it('a Linux store that cannot name its backend is weak', async () => {
    const { getSelectedStorageBackend: _drop, ...nameless } = safe;
    expect(await createAutoUnlockStore(deps({ platform: 'linux', secureStore: nameless })).status()).toMatchObject({ usable: false, reason: 'weak', backend: 'unknown' });
    const throwing = { ...safe, getSelectedStorageBackend: () => { throw new Error('no backend'); } };
    expect(await createAutoUnlockStore(deps({ platform: 'linux', secureStore: throwing })).status()).toMatchObject({ usable: false, reason: 'weak', backend: 'unknown' });
  });
});

describe('Windows without LOCALAPPDATA (spec 3.3)', () => {
  it('has no folder: nothing is read, written or removed', async () => {
    const rec = recordingFs();
    const store = createAutoUnlockStore(deps({ platform: 'win32', env: {}, fs: rec.fs }));
    expect(store.dir()).toBeNull();
    expect(await store.sealPassword('L1', null, 'pw')).toEqual({ ok: false, reason: 'unavailable' });
    expect(await store.readPassword('L1')).toEqual({ kind: 'missing' });
    expect(store.hasEntry('L1')).toBe(false);
    expect(store.removeEntry('L1')).toBe(false);
    expect(store.removeAll()).toBe(0);
    expect(store.removeAllExcept(['L1'])).toBe(0);
    expect(rec.names().filter((n) => !['existsSync'].includes(n))).toEqual([]);
  });
});

describe('the file on disk (spec 3.3)', () => {
  it('is named by the lineage key with the .auto.enc suffix', async () => {
    await createAutoUnlockStore(deps()).sealPassword('L1', null, 'pw');
    expect(fs.readdirSync(path.dirname(entryFile('L1')))).toEqual([`${vaultLineageToKey('L1')}.auto.enc`]);
  });

  it('is written to a temp file, flushed and closed, then renamed into place', async () => {
    const rec = recordingFs();
    await createAutoUnlockStore(deps({ fs: rec.fs })).sealPassword('L1', null, 'pw');
    const tmp = `${entryFile('L1')}.tmp`;
    const steps = rec.calls.filter((c) => ['openSync', 'writeSync', 'fsyncSync', 'closeSync', 'chmodSync', 'renameSync'].includes(c.name));
    expect(steps.map((c) => c.name)).toEqual(['chmodSync', 'openSync', 'writeSync', 'fsyncSync', 'closeSync', 'chmodSync', 'renameSync']);
    expect(steps[0].args).toEqual([path.dirname(tmp), 0o700]);
    expect(steps[5].args).toEqual([tmp, 0o600]);
    expect(steps[6].args).toEqual([tmp, entryFile('L1')]);
  });

  it('a failed write still closes the temp file and leaves none behind', async () => {
    const rec = recordingFs({ writeSync: () => { throw new Error('disk full'); } });
    expect(await createAutoUnlockStore(deps({ fs: rec.fs })).sealPassword('L1', null, 'pw')).toEqual({ ok: false, reason: 'write-failed' });
    expect(rec.names()).toContain('closeSync');
    expect(fs.readdirSync(path.dirname(entryFile('L1')))).toEqual([]);
  });

  it('tightens a folder that already exists to 0700, and excludes from Time Machine only a folder it created', async () => {
    const folder = path.dirname(entryFile('L1'));
    fs.mkdirSync(folder, { recursive: true, mode: 0o755 });
    fs.chmodSync(folder, 0o755);
    await createAutoUnlockStore(deps()).sealPassword('L1', null, 'pw');
    expect(fs.statSync(folder).mode & 0o777).toBe(0o700);
    expect(excluded).toEqual([]);
  });

  it('excludes a new folder from Time Machine on the seal that creates it', async () => {
    await createAutoUnlockStore(deps()).sealPassword('L1', null, 'pw');
    expect(excluded).toEqual([path.dirname(entryFile('L1'))]);
  });

  it('Windows sets no POSIX modes', async () => {
    const rec = recordingFs();
    await createAutoUnlockStore(deps({ platform: 'win32', env: { LOCALAPPDATA: path.join(root, 'Local') }, fs: rec.fs })).sealPassword('L1', null, 'pw');
    expect(rec.names()).toContain('renameSync');
    expect(rec.names()).not.toContain('chmodSync');
  });
});
