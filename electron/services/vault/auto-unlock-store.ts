/**
 * Saved unlock for the startup vaults (docs/AUTO_UNLOCK.md 3): the master password sealed with the
 * OS secure store, keyed by vault lineage, one entry per vault that opens at start.
 * The status is read fresh on every call and every seal checks it, so a weak Linux backend never
 * gets a new entry. Nothing here ever returns the password over IPC; callers stay in main.
 */

import fs from 'node:fs';
import path from 'node:path';
import { vaultLineageToKey } from './biometric-keys.js';
import { openSecret, sealSecret } from '../secure-store/secure-store.js';
import { keyStoreBackend, readKeyStore, sealedWithPublicKey, type KeyStoreSource } from '../secure-store/key-store.js';
import type { KeyStoreReason } from '../secure-store/key-store-rule.js';

export const AUTO_UNLOCK_SUFFIX = '.auto.enc';
const ENVELOPE_VERSION = 1;
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const LOG = '[auto-unlock]';

export type SecretStoreReason = KeyStoreReason;

export interface SecretStoreStatus {
  readonly usable: boolean;
  readonly reason: SecretStoreReason;
  /** 'keychain', 'dpapi', or the Linux backend name. */
  readonly backend: string;
  /** How the UI names the store: "system keychain", "Windows credential store", "system keyring". */
  readonly storeName: string;
}

export interface AutoUnlockStoreDeps {
  readonly secureStore: KeyStoreSource;
  readonly platform: NodeJS.Platform;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** getDataDir(): `{appData}/{app}/{env folder}`. */
  dataDir(): string;
  /** macOS: keep the folder out of Time Machine and Migration Assistant. Best effort. */
  excludeFromBackup(dir: string): Promise<void>;
  now(): number;
  readonly fs?: typeof fs;
}

interface AutoUnlockEnvelope {
  readonly v: number;
  readonly lineageId: string;
  readonly userId: string | null;
  readonly backend: string;
  readonly password: string;
  readonly sealedAt: number;
}

export type ReadResult =
  | { readonly kind: 'ok'; readonly password: string; readonly userId: string | null }
  | { readonly kind: 'missing' }
  | { readonly kind: 'unreadable' };

export type SealResult = { readonly ok: true } | { readonly ok: false; readonly reason: SecretStoreReason | 'write-failed' };

export interface AutoUnlockStore {
  status(): Promise<SecretStoreStatus>;
  dir(): string | null;
  /** Seals this vault's password and removes every other entry not in `keep` (default: all of them). */
  sealPassword(lineageId: string, userId: string | null, password: string, keep?: readonly string[]): Promise<SealResult>;
  readPassword(lineageId: string): Promise<ReadResult>;
  hasEntry(lineageId: string): boolean;
  removeEntry(lineageId: string): boolean;
  /** Returns how many entries it removed. */
  removeAll(): number;
  removeAllExcept(keep: string | readonly string[] | null): number;
  /** Removes every entry sealed with a key anyone has. For a start whose store cannot seal it again. */
  removeExposed(): number;
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

function storeNameFor(platform: NodeJS.Platform): string {
  if (platform === 'darwin') return 'system keychain';
  if (platform === 'win32') return 'Windows credential store';
  return 'system keyring';
}

function parseEnvelope(text: string): AutoUnlockEnvelope | null {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null) return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.v !== 'number' || typeof e.lineageId !== 'string' || typeof e.backend !== 'string' || typeof e.password !== 'string') return null;
  if (e.userId !== null && typeof e.userId !== 'string') return null;
  return { v: e.v, lineageId: e.lineageId, userId: e.userId as string | null, backend: e.backend, password: e.password, sealedAt: Number(e.sealedAt) || 0 };
}

export function createAutoUnlockStore(deps: AutoUnlockStoreDeps): AutoUnlockStore {
  const io = deps.fs ?? fs;

  const status = async (): Promise<SecretStoreStatus> => {
    const verdict = await readKeyStore(deps.secureStore, deps.platform);
    const storeName = storeNameFor(deps.platform);
    if (verdict.usable && deps.platform === 'win32' && !deps.env.LOCALAPPDATA) return { usable: false, reason: 'unavailable', backend: verdict.backend, storeName };
    return { ...verdict, storeName };
  };

  // Windows: under %LOCALAPPDATA%, which never roams with the profile (spec 3.3).
  const dir = (): string | null => {
    const dataDir = deps.dataDir();
    if (deps.platform !== 'win32') return path.join(dataDir, 'auto-unlock');
    const local = deps.env.LOCALAPPDATA;
    if (!local) return null;
    return path.join(local, path.basename(path.dirname(dataDir)), path.basename(dataDir), 'auto-unlock');
  };

  const fileFor = (lineageId: string): string | null => {
    const d = dir();
    return d === null ? null : path.join(d, `${vaultLineageToKey(lineageId)}${AUTO_UNLOCK_SUFFIX}`);
  };

  const entries = (): string[] => {
    const d = dir();
    if (d === null) return [];
    try {
      if (!io.existsSync(d)) return [];
      return io.readdirSync(d).filter((f) => f.endsWith(AUTO_UNLOCK_SUFFIX) || f.endsWith(`${AUTO_UNLOCK_SUFFIX}.tmp`)).map((f) => path.join(d, f));
    } catch (err) {
      console.warn(`${LOG} could not list saved unlocks`, { name: errName(err) });
      return [];
    }
  };

  const removeFiles = (files: readonly string[]): number => {
    let removed = 0;
    for (const f of files) {
      try {
        const existed = io.existsSync(f);
        io.rmSync(f, { force: true });
        if (existed && f.endsWith(AUTO_UNLOCK_SUFFIX)) removed += 1;
      } catch (err) {
        console.warn(`${LOG} could not remove a saved unlock`, { name: errName(err) });
      }
    }
    return removed;
  };

  const removeAll = (): number => removeFiles(entries());

  const removeAllExcept = (keep: string | readonly string[] | null): number => {
    const ids = keep === null ? [] : typeof keep === 'string' ? [keep] : keep;
    const kept = new Set(ids.map(fileFor));
    return removeFiles(entries().filter((f) => !kept.has(f)));
  };

  const isExposed = (file: string): boolean => {
    try {
      return sealedWithPublicKey(io.readFileSync(file), deps.platform);
    } catch (err) {
      console.warn(`${LOG} could not check how a saved unlock is sealed`, { name: errName(err) });
      return false;
    }
  };

  const removeExposed = (): number => {
    const removed = removeFiles(entries().filter(isExposed));
    if (removed > 0) console.warn(`${LOG} saved unlocks the key store did not protect were removed`, { count: removed });
    return removed;
  };

  const ensureDir = async (d: string): Promise<void> => {
    const created = !io.existsSync(d);
    io.mkdirSync(d, { recursive: true, mode: DIR_MODE });
    if (deps.platform !== 'win32') io.chmodSync(d, DIR_MODE);
    if (created && deps.platform === 'darwin') {
      try {
        await deps.excludeFromBackup(d);
      } catch (err) {
        console.warn(`${LOG} could not exclude the saved unlock folder from Time Machine`, { name: errName(err), message: err instanceof Error ? err.message.slice(0, 200) : '' });
      }
    }
  };

  const writeAtomic = (file: string, bytes: Buffer): void => {
    const tmp = `${file}.tmp`;
    const fd = io.openSync(tmp, 'w', FILE_MODE);
    try {
      io.writeSync(fd, bytes);
      io.fsyncSync(fd);
    } finally {
      io.closeSync(fd);
    }
    if (deps.platform !== 'win32') io.chmodSync(tmp, FILE_MODE);
    io.renameSync(tmp, file);
  };

  const sealPassword = async (lineageId: string, userId: string | null, password: string, keep: readonly string[] = []): Promise<SealResult> => {
    const s = await status();
    const file = fileFor(lineageId);
    if (!s.usable || file === null) {
      if (s.reason !== 'no-key') removeAll();
      console.warn(`${LOG} saved unlock refused: the secret store is not usable`, { reason: s.reason, backend: s.backend });
      return { ok: false, reason: s.reason };
    }
    try {
      await ensureDir(path.dirname(file));
      const envelope: AutoUnlockEnvelope = { v: ENVELOPE_VERSION, lineageId, userId, backend: s.backend, password, sealedAt: deps.now() };
      writeAtomic(file, await sealSecret(deps.secureStore, JSON.stringify(envelope)));
      removeAllExcept([lineageId, ...keep]);
      console.info(`${LOG} saved unlock stored`, { backend: s.backend });
      return { ok: true };
    } catch (err) {
      console.error(`${LOG} saved unlock could not be written`, { name: errName(err) });
      try {
        io.rmSync(`${file}.tmp`, { force: true });
      } catch {
        // Best effort: the next seal or start removes stray temp files.
      }
      return { ok: false, reason: 'write-failed' };
    }
  };

  const readPassword = async (lineageId: string): Promise<ReadResult> => {
    const file = fileFor(lineageId);
    if (file === null || !io.existsSync(file)) return { kind: 'missing' };
    try {
      const envelope = parseEnvelope(await openSecret(deps.secureStore, io.readFileSync(file), (sealed) => writeAtomic(file, sealed)));
      if (envelope === null || envelope.v !== ENVELOPE_VERSION || envelope.lineageId !== lineageId || envelope.backend !== keyStoreBackend(deps.secureStore, deps.platform)) {
        console.warn(`${LOG} saved unlock does not match this vault or store; kept`);
        return { kind: 'unreadable' };
      }
      return { kind: 'ok', password: envelope.password, userId: envelope.userId };
    } catch (err) {
      console.warn(`${LOG} saved unlock could not be read; kept`, { name: errName(err) });
      return { kind: 'unreadable' };
    }
  };

  const hasEntry = (lineageId: string): boolean => {
    const file = fileFor(lineageId);
    try {
      return file !== null && io.existsSync(file);
    } catch {
      return false;
    }
  };

  const removeEntry = (lineageId: string): boolean => {
    const file = fileFor(lineageId);
    return file !== null && removeFiles([file]) > 0;
  };

  return { status, dir, sealPassword, readPassword, hasEntry, removeEntry, removeAll, removeAllExcept, removeExposed };
}
