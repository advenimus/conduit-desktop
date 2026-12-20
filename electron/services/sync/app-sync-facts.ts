/**
 * What the app sync manager tells main-process listeners about personal vaults, besides the events
 * every window gets: an open that finished (with how its password was accepted), an open refused
 * with an error code, and each sync or session event as sent to the windows. Integration layer,
 * like app-sync-manager.ts.
 */

import { PersonalVaultOpenError } from '../vault-session/open-errors.js';
import type { RendererEmitter } from './host-events.js';
import type { UnlockDecision } from './types.js';

type AcceptedVia = Extract<UnlockDecision, { ok: true }>['via'];

export type VaultFact =
  | {
      readonly kind: 'opened';
      readonly lineageId: string;
      readonly path: string;
      /** How the password was accepted; null for a vault opened in place, with no sync. */
      readonly via: AcceptedVia | null;
    }
  | { readonly kind: 'open-refused'; readonly path: string; readonly code: string }
  | { readonly kind: 'event'; readonly channel: string; readonly payload: unknown };

export type VaultFactListener = (fact: VaultFact) => void;

export class VaultFacts {
  private readonly listeners: VaultFactListener[] = [];

  listen(listener: VaultFactListener): void {
    this.listeners.push(listener);
  }

  /** Never throws into sync: a listener that fails is logged. */
  tell(fact: VaultFact): void {
    for (const listener of this.listeners) {
      try {
        listener(fact);
      } catch (err) {
        console.error('[sync] vault fact listener failed', { kind: fact.kind, name: err instanceof Error ? err.name : 'Error' });
      }
    }
  }
}

/** The windows' emitter, with every event also told to the main-process listeners. */
export function observedEmitter<M>(windows: RendererEmitter<M>, facts: VaultFacts): RendererEmitter<M> {
  return {
    emit(channel, payload) {
      windows.emit(channel, payload);
      facts.tell({ kind: 'event', channel, payload });
    },
  };
}

export const openFacts = {
  opened(path: string, opened: { readonly lineageId: string; readonly unlock: { readonly via: AcceptedVia } | null }): VaultFact {
    return { kind: 'opened', lineageId: opened.lineageId, path, via: opened.unlock?.via ?? null };
  },
  refused(path: string, err: unknown): VaultFact | null {
    return err instanceof PersonalVaultOpenError ? { kind: 'open-refused', path, code: err.payload.code } : null;
  },
};
