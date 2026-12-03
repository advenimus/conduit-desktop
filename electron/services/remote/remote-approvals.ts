/**
 * What binds a paired phone's answer to one question: the question's id, a tag of the exact call it
 * asks about, and an offer this link made with an expiry. The host re-checks all three before the
 * answer reaches the approval queue. An always-ask question is allowed only with the phone's word
 * that the user just confirmed it with Face ID or the passcode; the host cannot check that itself.
 */

import { createHmac } from 'node:crypto';
import type { Answer, Question, QuestionKind } from '../approval-queue.js';
import type { RemoteError } from './remote-request.js';

export const NORMAL_OFFER_MS = 10 * 60_000;
export const ALWAYS_ASK_OFFER_MS = 2 * 60_000;
/** Offers kept per link; the oldest go first, well past what one chat list holds. */
export const OFFERS_MAX = 512;

/** How the phone says the user confirmed an always-ask answer just now. */
export type Verified = 'biometry' | 'passcode';

export interface RemoteAnswer {
  readonly requestId: string;
  readonly call: string;
  readonly offer: string;
  readonly answer: Answer;
  readonly verified: Verified | null;
}

/** A question as offered: what the offer binds to. */
export interface OfferedQuestion {
  readonly requestId: string;
  readonly kind: QuestionKind;
  readonly call: string;
  readonly chatId: string | null;
}

export interface ApprovalOffer {
  readonly id: string;
  readonly expiresInMs: number;
}

export type OfferCheck = { readonly ok: true; readonly chatId: string | null } | { readonly ok: false; readonly error: RemoteError };

interface Kept extends OfferedQuestion {
  readonly expiresAt: number;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, canonical(v)]));
}

/** A keyed tag of the whole question as asked, so it cannot be guessed back from what it binds. */
export function callTagOf(key: Buffer, question: Question): string {
  return createHmac('sha256', key).update(JSON.stringify(canonical(question))).digest('base64url');
}

const NOT_THIS: RemoteError = { code: 'refused', message: 'That answer is not for this question.' };
const EXPIRED: RemoteError = { code: 'expired', message: 'This question was shown too long ago. Open it again to answer.' };
const NOT_VERIFIED: RemoteError = { code: 'not_verified', message: 'Confirm with Face ID or the passcode to allow this.' };

export class ApprovalOffers {
  private readonly kept = new Map<string, Kept>();

  constructor(private readonly deps: { now(): number; newId(): string }) {}

  get size(): number {
    return this.kept.size;
  }

  offer(question: OfferedQuestion): ApprovalOffer {
    const now = this.deps.now();
    for (const [id, kept] of this.kept) if (kept.expiresAt <= now) this.kept.delete(id);
    const life = question.kind === 'always_ask' ? ALWAYS_ASK_OFFER_MS : NORMAL_OFFER_MS;
    const id = this.deps.newId();
    this.kept.set(id, { ...question, expiresAt: now + life });
    if (this.kept.size > OFFERS_MAX) this.kept.delete(this.kept.keys().next().value as string);
    return { id, expiresInMs: life };
  }

  check(reply: RemoteAnswer): OfferCheck {
    const kept = this.kept.get(reply.offer);
    if (!kept || kept.expiresAt <= this.deps.now()) return { ok: false, error: EXPIRED };
    if (kept.requestId !== reply.requestId || kept.call !== reply.call) return { ok: false, error: NOT_THIS };
    if (kept.kind === 'always_ask' && reply.answer.choice !== 'deny' && reply.verified === null) return { ok: false, error: NOT_VERIFIED };
    return { ok: true, chatId: kept.chatId };
  }
}
