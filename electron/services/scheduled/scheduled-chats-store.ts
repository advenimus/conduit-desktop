// The scheduled chats of every account on this computer, kept as one AES-256-GCM encrypted line under
// a random key the OS secure store seals, the way saved chats are kept. When the store cannot be used,
// or the saved key no longer opens, they are kept in memory until the app quits and the files on disk
// are left as they are. Nothing here leaves this computer.

import fs from 'node:fs';
import path from 'node:path';
import { secureStoreAvailable, type SecureStore } from '../secure-store/secure-store.js';
import { createLocalKey, openLine, openLocalKey, sealLine, writeAtomic } from '../secure-store/sealed-lines.js';
import type { ScheduledChatsStore } from './scheduler.js';
import type { ScheduledChat } from './scheduled-chat.js';

const KEY_FILE = 'scheduled.key';
const CHATS_FILE = 'scheduled-chats';
const AAD = Buffer.from('conduit-scheduled-chats-v1');
const LOG = '[scheduled]';

export interface ScheduledChatsStoreDeps {
  readonly secureStore: SecureStore;
  /** False when the OS secret store is missing or weak (a Linux desktop with no keyring). */
  storeUsable(): Promise<boolean>;
  dir(): string;
}

const errName = (err: unknown) => (err instanceof Error ? err.name : 'Error');

export function createScheduledChatsStore(deps: ScheduledChatsStoreDeps): ScheduledChatsStore {
  const keyFile = () => path.join(deps.dir(), KEY_FILE);
  const chatsFile = () => path.join(deps.dir(), CHATS_FILE);
  /** null until first used; false: kept in memory only. */
  let key: Buffer | false | null = null;
  let memory: readonly ScheduledChat[] | null = null;

  const ready = async (): Promise<Buffer | false> => {
    if (key !== null) return key;
    try {
      if (!(await deps.storeUsable()) || !(await secureStoreAvailable(deps.secureStore))) key = false;
      else if (fs.existsSync(keyFile())) key = (await openLocalKey(deps.secureStore, keyFile(), `${LOG} the scheduled chats key could not be opened; they are kept`)) ?? false;
      else key = await createLocalKey(deps.secureStore, keyFile());
    } catch (err) {
      console.warn(`${LOG} scheduled chats could not be saved; they are kept until the app quits`, { name: errName(err) });
      key = false;
    }
    return key;
  };

  const readDisk = (sealed: Buffer): unknown[] => {
    if (!fs.existsSync(chatsFile())) return [];
    const text = openLine(sealed, AAD, fs.readFileSync(chatsFile(), 'utf8').trim());
    try {
      const raw: unknown = text === null ? null : JSON.parse(text);
      if (Array.isArray(raw)) return raw;
    } catch {
      // Reported below, as a damaged file.
    }
    console.warn(`${LOG} the saved scheduled chats could not be read`);
    return [];
  };

  return {
    async load() {
      if (memory) return structuredClone([...memory]);
      const sealed = await ready();
      return sealed ? readDisk(sealed) : [];
    },
    async save(chats) {
      const sealed = await ready();
      if (!sealed) {
        memory = structuredClone([...chats]);
        return;
      }
      writeAtomic(chatsFile(), `${sealLine(sealed, AAD, JSON.stringify(chats))}\n`);
    },
  };
}
