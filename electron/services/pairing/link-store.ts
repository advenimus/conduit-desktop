/**
 * The keys of each phone paired to this host, kept per account in one file sealed by the OS key
 * store, in the main process only and outside every vault: the link must work while vaults are
 * locked. Where the key store does not protect secrets (key-store-rule.ts) nothing is written and
 * pairing is refused, so a link key is never on disk unprotected.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readKeyStore, sealedWithPublicKey, type KeyStoreSource } from '../secure-store/key-store.js';
import { DIR_MODE, writeAtomic } from '../secure-store/sealed-lines.js';
import { openSecret, sealSecret } from '../secure-store/secure-store.js';
import type { LinkRecord } from './host-pairing.js';

const FILE_VERSION = 1;
const KEY_BYTES = 32;
const APPROVAL_KEY_BYTES = 65;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class KeyStoreUnusableError extends Error {
  constructor() {
    super("This computer's key store can't keep pairing keys safe, so nothing was saved.");
    this.name = 'KeyStoreUnusableError';
  }
}

export interface LinkStore {
  canKeep(): Promise<boolean>;
  /** Adds (or replaces, by link id) a link for `account`. Rejects with KeyStoreUnusableError, writing nothing, where keys cannot be kept. */
  add(account: string, link: LinkRecord): Promise<void>;
  list(account: string): Promise<LinkRecord[]>;
  /** Drops a link of `account`; nothing happens when it is not kept. */
  remove(account: string, linkId: string): Promise<void>;
}

export interface LinkStoreDeps {
  store: KeyStoreSource;
  platform: NodeJS.Platform;
  dir: string;
}

const b64 = (bytes: Buffer) => bytes.toString('base64');

function toJson(link: LinkRecord): Record<string, unknown> {
  return {
    linkId: link.linkId,
    hostId: link.hostId,
    hostPrivate: b64(link.hostPrivate),
    hostPublic: b64(link.hostPublic),
    phonePublic: b64(link.phonePublic),
    linkSecret: b64(link.linkSecret),
    remoteName: link.remoteName,
    pairedAt: link.pairedAt,
    approvalKey: link.approvalKey ? b64(link.approvalKey) : null,
  };
}

function key(raw: unknown, size = KEY_BYTES): Buffer | null {
  if (typeof raw !== 'string') return null;
  const bytes = Buffer.from(raw, 'base64');
  return bytes.length === size ? bytes : null;
}

/** A link paired before phones sent an approval key has none; a damaged one is not a key. */
function approvalKeyOf(raw: unknown): { ok: true; key: Buffer | null } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, key: null };
  const bytes = key(raw, APPROVAL_KEY_BYTES);
  return bytes ? { ok: true, key: bytes } : { ok: false };
}

function fromJson(raw: unknown): LinkRecord | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const [hostPrivate, hostPublic, phonePublic, linkSecret] = [key(r.hostPrivate), key(r.hostPublic), key(r.phonePublic), key(r.linkSecret)];
  const approval = approvalKeyOf(r.approvalKey);
  if (!hostPrivate || !hostPublic || !phonePublic || !linkSecret || !approval.ok) return null;
  if (typeof r.linkId !== 'string' || !UUID_RE.test(r.linkId) || typeof r.hostId !== 'string' || !UUID_RE.test(r.hostId)) return null;
  if (typeof r.pairedAt !== 'number') return null;
  const remoteName = typeof r.remoteName === 'string' ? r.remoteName : null;
  return { linkId: r.linkId, hostId: r.hostId, hostPrivate, hostPublic, phonePublic, linkSecret, remoteName, pairedAt: r.pairedAt, approvalKey: approval.key };
}

export function createLinkStore(deps: LinkStoreDeps): LinkStore {
  const fileOf = (account: string) =>
    path.join(deps.dir, `links-${crypto.createHash('sha256').update(account).digest('hex').slice(0, 32)}.sealed`);
  const verdict = () => readKeyStore(deps.store, deps.platform);
  const canKeep = async () => (await verdict()).usable;

  async function list(account: string): Promise<LinkRecord[]> {
    const file = fileOf(account);
    if (!fs.existsSync(file)) return [];
    const { usable, reason } = await verdict();
    const raw = fs.readFileSync(file);
    if (!usable && sealedWithPublicKey(raw, deps.platform)) {
      fs.rmSync(file, { force: true });
      console.warn('[pairing] saved phone links the key store did not protect were removed; the phones must be paired again');
      return [];
    }
    if (!usable && reason !== 'no-key') return [];
    const text = await openSecret(deps.store, raw, (sealed) => writeAtomic(file, sealed));
    const parsed = JSON.parse(text) as { v?: unknown; links?: unknown };
    if (parsed.v !== FILE_VERSION || !Array.isArray(parsed.links)) return [];
    return parsed.links.map(fromJson).filter((l): l is LinkRecord => l !== null);
  }

  async function write(account: string, links: readonly LinkRecord[]): Promise<void> {
    const sealed = await sealSecret(deps.store, JSON.stringify({ v: FILE_VERSION, links: links.map(toJson) }));
    fs.mkdirSync(deps.dir, { recursive: true, mode: DIR_MODE });
    fs.chmodSync(deps.dir, DIR_MODE);
    writeAtomic(fileOf(account), sealed);
  }

  /** Changes run one at a time: each reads the file and writes it back, so two at once would lose one. */
  let changes: Promise<unknown> = Promise.resolve();
  function change(run: () => Promise<void>): Promise<void> {
    const next = changes.then(run);
    changes = next.catch(() => undefined);
    return next;
  }

  const add = (account: string, link: LinkRecord): Promise<void> =>
    change(async () => {
      if (!(await canKeep())) throw new KeyStoreUnusableError();
      await write(account, [...(await list(account)).filter((l) => l.linkId !== link.linkId), link]);
    });

  const remove = (account: string, linkId: string): Promise<void> =>
    change(async () => {
      const links = await list(account);
      const kept = links.filter((l) => l.linkId !== linkId);
      if (kept.length !== links.length) await write(account, kept);
    });

  return { canKeep, add, list, remove };
}
