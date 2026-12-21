/**
 * The team identity public key this computer has trusted for each person, per signed-in account, in
 * one file sealed by the OS key store (`identity-pins-<account hash>.sealed`). Where the key store
 * does not protect secrets (key-store-rule.ts) the pins are held for this run only, like the team key.
 * A pin file that does not open is an error, never an empty list: an empty list would trust anew.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readKeyStore, type KeyStoreSource } from '../secure-store/key-store.js';
import { DIR_MODE, writeAtomic } from '../secure-store/sealed-lines.js';
import { openSecret, sealSecret } from '../secure-store/secure-store.js';

const FILE_VERSION = 1;

export interface IdentityPinStore {
  get(account: string, userId: string): Promise<string | null>;
  set(account: string, userId: string, publicKeyB64: string): Promise<void>;
}

export interface IdentityPinStoreDeps {
  source(): { readonly store: KeyStoreSource; readonly platform: NodeJS.Platform };
  dir(): string;
}

type Pins = Record<string, string>;

function parsePins(text: string): Pins {
  const parsed = JSON.parse(text) as { v?: unknown; pins?: unknown };
  if (parsed.v !== FILE_VERSION || typeof parsed.pins !== 'object' || parsed.pins === null) {
    throw new Error('The saved identity keys of your teammates could not be read.');
  }
  const pins: Pins = {};
  for (const [userId, key] of Object.entries(parsed.pins as Record<string, unknown>)) {
    if (typeof key === 'string') pins[userId] = key;
  }
  return pins;
}

export function createIdentityPinStore(deps: IdentityPinStoreDeps): IdentityPinStore {
  const held = new Map<string, Pins>();
  let queue: Promise<unknown> = Promise.resolve();
  const fileOf = (account: string) =>
    path.join(deps.dir(), `identity-pins-${crypto.createHash('sha256').update(account).digest('hex').slice(0, 32)}.sealed`);
  const verdict = () => {
    const { store, platform } = deps.source();
    return readKeyStore(store, platform);
  };

  async function read(account: string): Promise<Pins> {
    const inMemory = held.get(account);
    if (inMemory) return { ...inMemory };
    const file = fileOf(account);
    if (!fs.existsSync(file)) return {};
    const { usable, reason } = await verdict();
    if (!usable && reason !== 'no-key') return {};
    const text = await openSecret(deps.source().store, fs.readFileSync(file), (sealed) => writeAtomic(file, sealed));
    return parsePins(text);
  }

  async function write(account: string, pins: Pins): Promise<void> {
    if (!(await verdict()).usable) {
      held.set(account, { ...pins });
      return;
    }
    const sealed = await sealSecret(deps.source().store, JSON.stringify({ v: FILE_VERSION, pins }));
    const dir = deps.dir();
    fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE });
    writeAtomic(fileOf(account), sealed);
    held.delete(account);
  }

  return {
    async get(account, userId) {
      await queue;
      return (await read(account))[userId] ?? null;
    },
    set(account, userId, publicKeyB64) {
      const next = queue.then(async () => write(account, { ...(await read(account)), [userId]: publicKeyB64 }));
      queue = next.catch(() => undefined);
      return next;
    },
  };
}
