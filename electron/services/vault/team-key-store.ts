/**
 * The team identity private key on this computer: `{dataDir}/conduit-identity-key-{userId}.enc`,
 * sealed by the OS secure store. Where the key store does not protect it (key-store-rule.ts), the
 * key is held in memory for this run only and the user brings it back with the recovery passphrase
 * or another device at the next start; unsealed copies are removed or sealed at start.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { requireAccountId } from './account-id.js';
import { openSecret, sealSecret } from '../secure-store/secure-store.js';
import { readKeyStore, sealedWithPublicKey, type KeyStoreSource } from '../secure-store/key-store.js';
import { teamKeyCopyStep, type KeyStoreVerdict, type SavedCopy } from '../secure-store/key-store-rule.js';
import { overwriteFileAtomic } from '../sync/paths.js';

const PREFIX = 'conduit-identity-key-';
const SUFFIX = '.enc';
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const LOG = '[team-key]';

export interface TeamKeyStoreDeps {
  source(): { readonly store: KeyStoreSource; readonly platform: NodeJS.Platform };
  dataDir(): string;
}

export interface TeamKeyStore {
  store(privateDer: Buffer, userId: string): Promise<void>;
  load(userId: string): Promise<Buffer | null>;
  has(userId: string): Promise<boolean>;
  /** A key is saved here, but the key store can't open it at this start. Making a new one would replace its recovery backup. */
  waiting(userId: string): Promise<boolean>;
  /** At start: removes or seals every unsealed copy, and every copy sealed under a weak store. */
  sweep(): Promise<void>;
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

/** The key as an earlier version wrote it where the store could not encrypt: base64 of the DER. */
function plainKey(raw: Buffer): Buffer | null {
  const text = raw.toString('utf-8').trim();
  if (!BASE64.test(text)) return null;
  const der = Buffer.from(text, 'base64');
  try {
    crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    return der;
  } catch {
    return null;
  }
}

export function createTeamKeyStore(deps: TeamKeyStoreDeps): TeamKeyStore {
  const held = new Map<string, Buffer>();
  const fileOf = (userId: string) => path.join(deps.dataDir(), `${PREFIX}${requireAccountId(userId)}${SUFFIX}`);
  const verdict = (): Promise<KeyStoreVerdict> => {
    const { store, platform } = deps.source();
    return readKeyStore(store, platform);
  };

  const hold = (userId: string, der: Buffer, file: string): Buffer => {
    held.set(userId, Buffer.from(der));
    fs.rmSync(file, { force: true });
    console.info(`${LOG} a saved team key the key store does not protect was removed; it is kept in memory for this run`);
    return der;
  };

  const open = async (file: string): Promise<Buffer> => {
    const b64 = await openSecret(deps.source().store, fs.readFileSync(file), (sealed) => overwriteFileAtomic(file, sealed));
    return Buffer.from(b64, 'base64');
  };

  const fromDisk = async (userId: string, v: KeyStoreVerdict): Promise<Buffer | null> => {
    const file = fileOf(userId);
    if (!fs.existsSync(file)) return null;
    const raw = fs.readFileSync(file);
    const plain = plainKey(raw);
    const sealedCopy: SavedCopy = sealedWithPublicKey(raw, deps.source().platform) ? 'exposed' : 'sealed';
    const copy: SavedCopy = plain === null ? sealedCopy : 'plain';
    switch (teamKeyCopyStep(v, copy)) {
      case 'open':
        return open(file);
      case 'reseal':
        overwriteFileAtomic(file, await sealSecret(deps.source().store, plain!.toString('base64')));
        console.info(`${LOG} an unsealed team key was sealed by the key store`);
        return plain;
      case 'hold-and-remove':
        return hold(userId, plain!, file);
      case 'open-then-remove':
        try {
          return hold(userId, await open(file), file);
        } catch (err) {
          console.warn(`${LOG} a saved team key could not be opened this start; kept`, { name: errName(err) });
          return null;
        }
      default:
        return null;
    }
  };

  return {
    async store(privateDer, userId) {
      requireAccountId(userId);
      if (!(await verdict()).usable) {
        held.set(userId, Buffer.from(privateDer));
        return;
      }
      const dir = deps.dataDir();
      fs.mkdirSync(dir, { recursive: true });
      overwriteFileAtomic(fileOf(userId), await sealSecret(deps.source().store, privateDer.toString('base64')));
      held.delete(userId);
    },

    async load(userId) {
      requireAccountId(userId);
      const inMemory = held.get(userId);
      if (inMemory) return Buffer.from(inMemory);
      return fromDisk(userId, await verdict());
    },

    async has(userId) {
      requireAccountId(userId);
      if (held.has(userId)) return true;
      return (await verdict()).usable && fs.existsSync(fileOf(userId));
    },

    async waiting(userId) {
      requireAccountId(userId);
      return !held.has(userId) && fs.existsSync(fileOf(userId)) && !(await verdict()).usable;
    },

    async sweep() {
      const dir = deps.dataDir();
      if (!fs.existsSync(dir)) return;
      const v = await verdict();
      for (const name of fs.readdirSync(dir)) {
        if (!name.startsWith(PREFIX) || !name.endsWith(SUFFIX)) continue;
        const userId = name.slice(PREFIX.length, -SUFFIX.length);
        const raw = fs.readFileSync(path.join(dir, name));
        if (v.usable && plainKey(raw) === null && !sealedWithPublicKey(raw, deps.source().platform)) continue;
        try {
          (await fromDisk(userId, v))?.fill(0);
        } catch (err) {
          console.warn(`${LOG} a saved team key could not be checked at start`, { name: errName(err) });
        }
      }
    },
  };
}
