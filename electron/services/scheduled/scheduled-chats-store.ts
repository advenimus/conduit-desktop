// The scheduled chats of every account on this computer, kept as one AES-256-GCM encrypted line under
// a random key the OS secure store seals, the way saved chats are kept (sealed-store.ts). When the
// store cannot be used, or the saved file does not open, they are kept in memory until the app quits
// and the file on disk is left as it is until the user starts over. Nothing here leaves this computer.

import fs from 'node:fs';
import path from 'node:path';
import { openLine, sealLine, writeAtomic } from '../secure-store/sealed-lines.js';
import { sealedStoreKey, type SealedStoreDeps } from '../secure-store/sealed-store.js';
import type { ScheduledChatsStore } from './scheduler.js';

const KEY_FILE = 'scheduled.key';
const CHATS_FILE = 'scheduled-chats';
const AAD = Buffer.from('conduit-scheduled-chats-v1');
const LOG = '[scheduled]';

export type ScheduledChatsStoreDeps = SealedStoreDeps;

export function createScheduledChatsStore(deps: ScheduledChatsStoreDeps): ScheduledChatsStore {
  const keyFile = () => path.join(deps.dir(), KEY_FILE);
  const chatsFile = () => path.join(deps.dir(), CHATS_FILE);

  /** The saved list; null when the file is damaged or not sealed with this key. */
  const readDisk = (key: Buffer): unknown[] | null => {
    const text = openLine(key, AAD, fs.readFileSync(chatsFile(), 'utf8').trim());
    try {
      const raw: unknown = text === null ? null : JSON.parse(text);
      return Array.isArray(raw) ? raw : null;
    } catch {
      return null;
    }
  };

  const key = sealedStoreKey({
    secureStore: deps.secureStore,
    storeUsable: deps.storeUsable,
    keyFile,
    hasSaved: () => fs.existsSync(chatsFile()),
    opens: (k) => {
      const opens = readDisk(k) !== null;
      if (!opens) console.warn(`${LOG} the saved scheduled chats could not be read; they are kept`);
      return opens;
    },
    warnings: {
      keyNotOpened: `${LOG} the scheduled chats key could not be opened; they are kept`,
      notOpened: `${LOG} scheduled chats could not be saved; they are kept until the app quits`,
      keyNotMade: `${LOG} could not make the scheduled chats key; they are kept until the app quits`,
    },
  });
  /** What is not on disk: the store cannot be used, the saved file does not open, or a write failed and waits for the next save. */
  let memory: readonly unknown[] | null = null;

  const write = async (chats: readonly unknown[]): Promise<void> => {
    const open = await key.forWrite();
    if (open === null) {
      memory = structuredClone([...chats]);
      return;
    }
    try {
      writeAtomic(chatsFile(), `${sealLine(open, AAD, JSON.stringify(chats))}\n`);
      memory = null;
    } catch (err) {
      // The file is written whole each time, so the next save writes these too.
      console.warn(`${LOG} scheduled chats could not be saved; they are written with the next save`, { name: err instanceof Error ? err.name : 'Error' });
      memory = structuredClone([...chats]);
    }
  };

  return {
    status: () => key.status(),
    async load() {
      if (memory) return structuredClone([...memory]);
      if ((await key.status()) !== 'saved') return [];
      const open = key.current();
      return open && fs.existsSync(chatsFile()) ? (readDisk(open) ?? []) : [];
    },
    async save(chats) {
      if ((await key.status()) === 'saved') return write(chats);
      memory = structuredClone([...chats]);
    },
    async startOver() {
      const held = memory;
      if (!(await key.startOver(() => fs.rmSync(chatsFile(), { force: true })))) return;
      if (held) await write(held);
    },
  };
}
