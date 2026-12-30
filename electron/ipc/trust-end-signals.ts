/**
 * Which facts about a personal vault end its trust: its master password changed (on another
 * computer, learned through sync while open or at unlock) or it belongs to another account. When
 * an open cannot tell whether the password changed, trust ends.
 */

import type { VaultFact } from '../services/sync/app-sync-facts.js';
import type { TrustEndCause } from './vault-trust-rules.js';

/** The vault whose trust ends: by its id, or (for a refused unlock) by its file. */
export interface TrustEndSignal {
  readonly vaultId: string | null;
  readonly path: string | null;
  readonly cause: TrustEndCause;
}

const PASSWORD_PAUSES: ReadonlySet<unknown> = new Set(['epoch-newer', 'epoch-legacy', 'epoch-concurrent']);
const REFUSALS: ReadonlyMap<string, TrustEndCause> = new Map([
  ['VAULT_PASSWORD_CHANGED_ELSEWHERE', 'password-change'],
  ['VAULT_NOT_OWNER', 'lost-rights'],
]);

/** An event payload as sent, read field by field: any of them may be missing or of another type. */
type Payload = { readonly lineageId?: unknown; readonly pauseReason?: unknown; readonly prompts?: unknown; readonly reason?: unknown };

function lineageOf(p: Payload): string | null {
  return typeof p.lineageId === 'string' && p.lineageId !== '' ? p.lineageId : null;
}

function waitsForNewPassword(p: Payload): boolean {
  const prompts = p.prompts;
  if (!Array.isArray(prompts)) return false;
  return PASSWORD_PAUSES.has(p.pauseReason) || prompts.some((x: { readonly kind?: unknown } | null) => PASSWORD_PAUSES.has(x?.kind));
}

function eventCause(channel: string, p: Payload): TrustEndCause | null {
  if (channel === 'sync:state-changed') return waitsForNewPassword(p) ? 'password-change' : null;
  if (channel === 'vault:session-displaced') return p.reason === 'not_owner' ? 'lost-rights' : null;
  return null;
}

export function trustEndSignalOf(fact: VaultFact): TrustEndSignal | null {
  if (fact.kind === 'opened') {
    return fact.via === null || fact.via === 'w-current' ? null : { vaultId: fact.lineageId, path: null, cause: 'password-change' };
  }
  if (fact.kind === 'open-refused') {
    const cause = REFUSALS.get(fact.code);
    return cause === undefined ? null : { vaultId: null, path: fact.path, cause };
  }
  const p = (fact.payload ?? {}) as Payload;
  const vaultId = lineageOf(p);
  const cause = vaultId === null ? null : eventCause(fact.channel, p);
  return cause === null ? null : { vaultId, path: null, cause };
}
