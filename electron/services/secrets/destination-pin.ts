/**
 * Destination pins (docs/KNOWLEDGE_BASE.md 2.2): the fields that decide where an entry's secrets go
 * (address, port, type, the credential it signs in with, the entry an embedded secret belongs to), as
 * this device last saw the user accept them. A pin is a keyed hash under a key derived from the vault
 * key, kept on this device only. Entry rows reach the vault from other devices, the server and the
 * shared vault file without proof of who wrote them, so a secret is typed without asking only into a
 * destination whose pin still matches.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readEmbedded } from '../knowledge/kb-model.js';
import type { SessionVault } from '../session-record.js';

const KEY_INFO = 'conduit-destination-pin-v1';
const KEY_LENGTH = 32;
const STORE_VERSION = 1;
const FILE_NAME = 'destination-pins.json';
const MAC = /^[0-9a-f]{64}$/;

/** The vault reads a pin needs. */
export interface PinVault {
  getEntryMeta(id: string): { entry_type: string; host: string | null; port?: number | null; config: unknown };
  resolveCredential(entryId: string): { source_entry_id: string | null } | null;
  getEncryptionKey(): Buffer;
}

type PinMap = Readonly<Record<string, string>>;

/** Where pins are kept, per vault. */
export interface PinStorage {
  read(vault: SessionVault): PinMap;
  write(vault: SessionVault, pins: PinMap): void;
}

function vaultLabel(vault: SessionVault): string {
  return `${vault.kind}:${vault.vaultId}`;
}

function credentialOf(vault: PinVault, id: string): string | null {
  try {
    return vault.resolveCredential(id)?.source_entry_id ?? null;
  } catch {
    return null;
  }
}

function hostOf(vault: PinVault, id: string | null): string | null {
  if (id === null) return null;
  try {
    return vault.getEntryMeta(id).host ?? null;
  } catch {
    return null;
  }
}

/** The destination fields of `id`, in a fixed order. Throws when the vault has no such entry. */
function destinationFields(vault: PinVault, ref: SessionVault, id: string): string {
  const meta = vault.getEntryMeta(id);
  const credentialId = credentialOf(vault, id);
  const owner = readEmbedded(meta.config)?.owner_id;
  return JSON.stringify([
    KEY_INFO,
    vaultLabel(ref),
    id,
    meta.entry_type,
    meta.host ?? null,
    meta.port ?? null,
    credentialId,
    credentialId === id ? null : hostOf(vault, credentialId),
    typeof owner === 'string' && owner ? owner : null,
  ]);
}

function pinOf(vault: PinVault, ref: SessionVault, id: string): string {
  const key = Buffer.from(crypto.hkdfSync('sha256', vault.getEncryptionKey(), Buffer.from(vaultLabel(ref)), KEY_INFO, KEY_LENGTH));
  return crypto.createHmac('sha256', key).update(destinationFields(vault, ref, id)).digest('hex');
}

export class DestinationPins {
  constructor(private readonly storage: PinStorage) {}

  /** True when `id`'s destination fields are the ones pinned on this device. False whenever they can't be read. */
  matches(ref: SessionVault, vault: PinVault, id: string): boolean {
    const saved = this.storage.read(ref)[id];
    if (typeof saved !== 'string' || !MAC.test(saved)) return false;
    let current: string;
    try {
      current = pinOf(vault, ref, id);
    } catch {
      return false;
    }
    return crypto.timingSafeEqual(Buffer.from(saved, 'hex'), Buffer.from(current, 'hex'));
  }

  /** Pins each entry's destination fields as they are now; an entry that can't be read is skipped. */
  pin(ref: SessionVault, vault: PinVault, ids: readonly string[]): void {
    const next: Record<string, string> = { ...this.storage.read(ref) };
    let changed = false;
    for (const id of ids) {
      let pin: string;
      try {
        pin = pinOf(vault, ref, id);
      } catch {
        continue;
      }
      if (next[id] !== pin) {
        next[id] = pin;
        changed = true;
      }
    }
    if (changed) this.storage.write(ref, next);
  }
}

export function memoryPinStorage(): PinStorage {
  const vaults = new Map<string, PinMap>();
  return {
    read: (vault) => vaults.get(vaultLabel(vault)) ?? {},
    write: (vault, pins) => void vaults.set(vaultLabel(vault), { ...pins }),
  };
}

type StoreFile = { version: number; vaults: Record<string, Record<string, string>> };

function validPins(value: unknown): Record<string, string> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const out: Record<string, string> = {};
  for (const [id, mac] of Object.entries(value)) {
    if (typeof mac === 'string' && MAC.test(mac)) out[id] = mac;
  }
  return out;
}

function parseStore(text: string): StoreFile['vaults'] {
  const raw = JSON.parse(text) as Partial<StoreFile> | null;
  if (!raw || raw.version !== STORE_VERSION || typeof raw.vaults !== 'object' || raw.vaults === null) return {};
  const vaults: StoreFile['vaults'] = {};
  for (const [label, pins] of Object.entries(raw.vaults)) {
    const valid = validPins(pins);
    if (valid) vaults[label] = valid;
  }
  return vaults;
}

/** Pins in `{dataDir}/destination-pins.json`, on this device only; an unreadable file counts as no pins. */
export function filePinStorage(dataDir: () => string): PinStorage {
  let cache: StoreFile['vaults'] | null = null;
  const file = () => path.join(dataDir(), FILE_NAME);
  const load = (): StoreFile['vaults'] => {
    if (cache) return cache;
    try {
      cache = parseStore(fs.readFileSync(file(), 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[destination-pins] the pin file could not be read; secrets ask before typing until pinned again');
      cache = {};
    }
    return cache;
  };
  return {
    read: (vault) => load()[vaultLabel(vault)] ?? {},
    write: (vault, pins) => {
      const next = { ...load(), [vaultLabel(vault)]: { ...pins } };
      const target = file();
      const tmp = `${target}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ version: STORE_VERSION, vaults: next }), { mode: 0o600 });
      fs.renameSync(tmp, target);
      cache = next;
    },
  };
}
