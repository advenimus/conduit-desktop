/**
 * Where a stored secret may be typed without asking the user (docs/KNOWLEDGE_BASE.md 2.2): only into
 * a session of the asset it belongs to, while that asset's destination pin on this device matches
 * (destination-pin.ts), for a web asset only while the page is on the site saved on the entry, and
 * only where it does not show back to the agent: a password field filled on a page no agent script
 * ran in. Anywhere else counts as revealing it and is an always-ask action. A username is not
 * secret (agents read it with the credential), so it needs only the asset.
 */

import type { SecretPart } from '../approval-queue.js';
import type { ShownReason } from './shown-reason.js';

import type { SessionVault } from '../session-record.js';
import { sameVault } from '../vault-lock-scope.js';

/** The entry a ref names: a credential, an embedded secret, or an asset's own login. */
export interface SecretOwnership {
  readonly id: string;
  /** The vault the secret was read from; null when it is not known as an open vault. */
  readonly vault: SessionVault | null;
  /** For an embedded secret, the entry whose notes hold it. */
  readonly ownerId: string | null;
  /** The secret's own entry matches its destination pin on this device (so `ownerId` is the one the user accepted). */
  readonly pinned: boolean;
}

/** The asset a session was opened from, read from the vault the session was opened from. */
export interface AssetFacts {
  readonly id: string;
  readonly vault: SessionVault;
  readonly entryType: string;
  /** The credential entry the asset logs in with (its own login, a linked or an inherited credential). */
  readonly credentialId: string | null;
  /** The address saved on the entry; for a web asset, the site its secrets may be typed into. */
  readonly site: string | null;
  /** The asset's address, type and credential match its destination pin on this device. */
  readonly pinned: boolean;
}

export type { ShownReason };

export type Destination =
  /** A session Conduit has no record of: nothing is typed into it. */
  | { readonly kind: 'unknown' }
  /** A connection to a server the caller named, not a saved asset. */
  | { readonly kind: 'new_connection' }
  | {
      readonly kind: 'session';
      /** null for a local shell, a server typed in by hand, or an asset whose vault is not open. */
      readonly asset: AssetFacts | null;
      /**
       * For a web session, the address of the document the text goes into (the focused frame for
       * typing, the top page for filling a field); null for every other session, or when it is not known.
       */
      readonly page: string | null;
      readonly web: boolean;
      /** How the agent could read back what is typed here; null only where it can't. */
      readonly shows: ShownReason | null;
    };

export type Verdict = 'type' | 'ask' | 'refuse';

/** Copies of a vault share entry ids, so a secret belongs to an asset only in the asset's own vault. */
export function belongsTo(secret: SecretOwnership, asset: AssetFacts): boolean {
  if (!sameVault(secret.vault, asset.vault)) return false;
  return secret.id === asset.id || secret.ownerId === asset.id || secret.id === asset.credentialId;
}

function webAddress(text: string | null): URL | null {
  if (text === null) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
}

/**
 * The page is on the saved site: the same host name and port. A site saved with https matches only
 * https pages; one saved with http also matches the https version of the same address.
 */
export function pageMatchesSite(page: string | null, site: string | null): boolean {
  const p = webAddress(page);
  const s = webAddress(site);
  if (!p || !s) return false;
  if (p.hostname !== s.hostname || p.port !== s.port) return false;
  return s.protocol === 'http:' || p.protocol === 'https:';
}

/** Both ends of the match are the ones the user accepted on this device. */
function pinned(secret: SecretOwnership, asset: AssetFacts): boolean {
  return asset.pinned && (secret.ownerId !== asset.id || secret.pinned);
}

export function typingVerdict(secret: SecretOwnership, destination: Destination, part: SecretPart): Verdict {
  if (destination.kind === 'new_connection') return 'ask';
  if (destination.kind !== 'session') return 'refuse';
  if (!reachesItsAsset(secret, destination)) return 'ask';
  return part === 'username' || destination.shows === null ? 'type' : 'ask';
}

/** The destination is a session of the asset the secret belongs to, on its saved site for a web asset. */
export function reachesItsAsset(owned: SecretOwnership, destination: Destination): boolean {
  if (destination.kind !== 'session') return false;
  const { asset } = destination;
  if (asset === null || !belongsTo(owned, asset) || !pinned(owned, asset)) return false;
  if (!destination.web) return asset.entryType !== 'web';
  return asset.entryType === 'web' && pageMatchesSite(destination.page, asset.site);
}

/** The verdict for one request: refuse if any ref is refused, ask if any must ask, else type. */
export function combinedVerdict(verdicts: readonly Verdict[]): Verdict {
  if (verdicts.includes('refuse')) return 'refuse';
  return verdicts.includes('ask') ? 'ask' : 'type';
}
