// Questions to the user about a server Conduit has not trusted yet, or whose key changed. Each waits for
// Trust once, Always trust or Cancel in the app's dialog; no answer within the timeout counts as Cancel.

import { randomUUID } from 'node:crypto';
import type { CertificateFacts } from './certificate-facts.js';
import type { ServerProtocol } from './known-hosts.js';

export const TRUST_PROMPT_TIMEOUT_MS = 60_000;

export type TrustAnswer = 'once' | 'always' | 'cancel';
export type TrustPromptOutcome = TrustAnswer | 'timeout' | 'no-window' | 'aborted';

export interface PreviousIdentity {
  fingerprint: string;
  description: string;
  trusted_at: string;
}

export interface TrustPromptInfo {
  request_id: string;
  protocol: ServerProtocol;
  kind: 'new' | 'changed';
  /** 'gateway' for an RD Gateway's certificate. */
  hop: 'gateway' | 'target';
  host: string;
  port: number;
  connection_name: string | null;
  fingerprint: string;
  description: string;
  /** null for an SSH host key. */
  certificate: CertificateFacts | null;
  previous: PreviousIdentity | null;
}

export interface TrustPromptNotifier {
  /** False when no window can show the dialog. */
  requested(info: TrustPromptInfo): boolean;
  resolved(requestId: string, outcome: TrustPromptOutcome): void;
}

interface Pending {
  info: TrustPromptInfo;
  finish: (outcome: TrustPromptOutcome) => void;
}

export class TrustPromptManager {
  private pending = new Map<string, Pending>();
  private notifier: TrustPromptNotifier | null = null;

  constructor(private readonly timeoutMs = TRUST_PROMPT_TIMEOUT_MS) {}

  setNotifier(notifier: TrustPromptNotifier | null): void {
    this.notifier = notifier;
  }

  request(info: Omit<TrustPromptInfo, 'request_id'>, signal?: AbortSignal): Promise<TrustPromptOutcome> {
    if (signal?.aborted) return Promise.resolve('aborted');
    const notifier = this.notifier;
    if (!notifier) return Promise.resolve('no-window');
    const full: TrustPromptInfo = { ...info, request_id: randomUUID() };

    return new Promise<TrustPromptOutcome>((resolve) => {
      const onAbort = () => this.settle(full.request_id, 'aborted');
      const timer = setTimeout(() => this.settle(full.request_id, 'timeout'), this.timeoutMs);
      this.pending.set(full.request_id, {
        info: full,
        finish: (outcome) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          resolve(outcome);
        },
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      if (!notifier.requested(full)) this.settle(full.request_id, 'no-window');
    });
  }

  /** The user's answer from the dialog. False when the question already ended. */
  answer(requestId: string, answer: TrustAnswer): boolean {
    return this.settle(requestId, answer);
  }

  listPending(): TrustPromptInfo[] {
    return [...this.pending.values()].map((p) => p.info);
  }

  private settle(requestId: string, outcome: TrustPromptOutcome): boolean {
    const entry = this.pending.get(requestId);
    if (!entry) return false;
    this.pending.delete(requestId);
    entry.finish(outcome);
    this.notifier?.resolved(requestId, outcome);
    return true;
  }
}
