// Electron app started by run.mjs. Writes or reads every kind of secret file Conduit keeps on this
// computer, with Conduit's own compiled store code, then prints one line of JSON and quits.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, safeStorage, session } from 'electron';

const { PROBE_MODE: mode, PROBE_DIR: dir, PROBE_CODE: code } = process.env;
const GIVE_UP_MS = 40_000;
const USER = 'probe-user';
const LINEAGE = 'probe-lineage';
const TEXT = 'throwaway-\u00e9\u{1F511}';
const COOKIE_URL = 'https://probe.invalid';

app.setName('Conduit Upgrade Probe');
app.setPath('userData', path.join(dir, 'profile'));

const finish = (result, exitCode) => {
  fs.writeSync(1, `PROBE ${JSON.stringify(result)}\n`);
  app.exit(exitCode);
};
setTimeout(() => finish({ error: 'the probe ran out of time' }, 3), GIVE_UP_MS);

const load = (file) => import(pathToFileURL(path.join(code, 'services', file)).href);

async function stores() {
  const { platform } = process;
  const [{ openSecret, sealSecret }, { readKeyStore, sealedWithPublicKey }, sessionFile, teamKey, autoUnlock, lines] = await Promise.all([
    load('secure-store/secure-store.js'), load('secure-store/key-store.js'), load('auth/session-file.js'), load('vault/team-key-store.js'),
    load('vault/auto-unlock-store.js'), load('secure-store/sealed-lines.js'),
  ]);
  const data = path.join(dir, 'app', 'data');
  fs.mkdirSync(data, { recursive: true });
  const at = (name) => path.join(data, name);
  const signIn = JSON.stringify({ session: TEXT });
  const team = teamKey.createTeamKeyStore({ source: () => ({ store: safeStorage, platform }), dataDir: () => data });
  const auto = autoUnlock.createAutoUnlockStore({
    secureStore: safeStorage, platform, env: { LOCALAPPDATA: path.join(dir, 'local') }, dataDir: () => data, excludeFromBackup: async () => {}, now: () => 0,
  });
  return {
    // Linux: without a key from the keyring everything below would open anywhere, and prove nothing.
    'key of its own': {
      seal: async () => {
        const { usable, reason } = await readKeyStore(safeStorage, platform);
        if (!usable) throw new Error(`the key store is not usable: ${reason}`);
        fs.writeFileSync(at('own-key.enc'), await sealSecret(safeStorage, TEXT));
      },
      opens: async () => {
        const sealed = fs.readFileSync(at('own-key.enc'));
        if (sealedWithPublicKey(sealed, platform)) throw new Error('sealed with the public key');
        return (await openSecret(safeStorage, sealed, () => {})) === TEXT;
      },
    },
    'sign-in session': {
      seal: () => sessionFile.writeSessionFile(safeStorage, platform, at('session.enc'), signIn),
      opens: async () => (await sessionFile.readSessionFile(safeStorage, platform, at('session.enc'))) === signIn,
    },
    'team key': {
      seal: () => team.store(Buffer.from(TEXT), USER),
      opens: async () => (await team.load(USER))?.toString() === TEXT,
    },
    'automatic unlock': {
      seal: async () => {
        if (!(await auto.sealPassword(LINEAGE, USER, TEXT)).ok) throw new Error('not sealed');
      },
      opens: async () => (await auto.readPassword(LINEAGE)).password === TEXT,
    },
    // Quick Unlock's file, without its Touch ID or Windows Hello prompt.
    'quick unlock': {
      seal: async () => fs.writeFileSync(at('quick.bio.enc'), await sealSecret(safeStorage, TEXT)),
      opens: async () => (await openSecret(safeStorage, fs.readFileSync(at('quick.bio.enc')), () => {})) === TEXT,
    },
    'sealed history': {
      seal: async () => {
        const key = await lines.createLocalKey(safeStorage, at('lines.key'));
        fs.writeFileSync(at('lines.jsonl'), lines.sealLine(key, Buffer.from('probe'), TEXT));
      },
      opens: async () => {
        const key = await lines.openLocalKey(safeStorage, at('lines.key'), 'the key did not open');
        return key !== null && lines.openLine(key, Buffer.from('probe'), fs.readFileSync(at('lines.jsonl'), 'utf8')) === TEXT;
      },
    },
    'web tab cookie': {
      seal: async () => {
        await session.defaultSession.cookies.set({ url: COOKIE_URL, name: 'probe', value: 'kept', expirationDate: Date.now() / 1000 + 86_400 });
        await session.defaultSession.cookies.flushStore();
      },
      opens: async () => (await session.defaultSession.cookies.get({ url: COOKIE_URL }))[0]?.value === 'kept',
    },
  };
}

async function run() {
  await app.whenReady();
  const result = { electron: process.versions.electron, mode, stores: {} };
  if (process.platform === 'linux') result.backend = safeStorage.getSelectedStorageBackend();
  for (const [name, store] of Object.entries(await stores())) {
    try {
      result.stores[name] = mode === 'seal' ? (await store.seal(), true) : await store.opens();
    } catch (err) {
      result.stores[name] = String(err?.message ?? err);
    }
  }
  finish(result, 0);
}

run().catch((err) => finish({ error: String(err?.message ?? err) }, 1));
