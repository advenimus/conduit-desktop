/**
 * What binds a paired phone's answer to one question: the question's id, a tag of the exact call it
 * asks about, and an offer this link made with an expiry and a nonce. The host re-checks all of them
 * before the answer reaches the approval queue. An always-ask question is allowed only with a
 * signature over that offer by the key the phone made at pairing, which its Secure Enclave uses only
 * after Face ID or the passcode (approval-signature.ts).
 */

import { createHmac } from 'node:crypto';
import type { Answer, Question, QuestionKind } from '../approval-queue.js';
import { verifyApproval } from './approval-signature.js';
import type { RemoteError } from './remote-request.js';

export const NORMAL_OFFER_MS = 10 * 60_000;
export const ALWAYS_ASK_OFFER_MS = 2 * 60_000;
/** Offers kept per link; the oldest go first, well past what one chat list holds. */
export const OFFERS_MAX = 512;

export interface RemoteAnswer {
  readonly requestId: string;
  readonly call: string;
  readonly offer: string;
  readonly answer: Answer;
  /** The phone key's signature over the offer and the choice; needed to allow an always-ask question. */
  readonly sig: string | null;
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
  /** By the host's clock, in milliseconds since 1970; the phone signs it, and counts down from `expiresInMs`. */
  readonly expiresAt: number;
  readonly nonce: string;
}

export type OfferCheck = { readonly ok: true; readonly chatId: string | null; /** The phone's key signed the answer (Face ID, Touch ID or the passcode). */ readonly signed: boolean } | { readonly ok: false; readonly error: RemoteError };

interface Kept extends OfferedQuestion {
  readonly expiresAt: number;
  readonly nonce: string;
}

/**
 * A keyed tag of the whole question as asked, so it cannot be guessed back from what it binds. A
 * question is never changed once asked, so its tag stays the same while it waits.
 */
export function callTagOf(key: Buffer, question: Question): string {
  return createHmac('sha256', key).update(JSON.stringify(question)).digest('base64url');
}

const NOT_THIS: RemoteError = { code: 'refused', message: 'That answer is not for this question.' };
const EXPIRED: RemoteError = { code: 'expired', message: 'This question was shown too long ago. Open it again to answer.' };
const NOT_VERIFIED: RemoteError = { code: 'not_verified', message: 'Confirm it is you on your phone to allow this.' };
const PAIR_AGAIN: RemoteError = { code: 'not_verified', message: 'Pair again to approve this from your phone.' };

export interface ApprovalOffersDeps {
  now(): number;
  newId(): string;
  newNonce(): string;
  readonly linkId: string;
  /** The key the phone sent at pairing; null for a link paired before phones sent one. */
  readonly approvalKey: Buffer | null;
}

export class ApprovalOffers {
  private readonly kept = new Map<string, Kept>();

  constructor(private readonly deps: ApprovalOffersDeps) {}

  get size(): number {
    return this.kept.size;
  }

  offer(question: OfferedQuestion): ApprovalOffer {
    const now = this.deps.now();
    for (const [id, kept] of this.kept) if (kept.expiresAt <= now) this.kept.delete(id);
    const life = question.kind === 'always_ask' ? ALWAYS_ASK_OFFER_MS : NORMAL_OFFER_MS;
    const id = this.deps.newId();
    const offered = { expiresAt: now + life, nonce: this.deps.newNonce() };
    this.kept.set(id, { ...question, ...offered });
    if (this.kept.size > OFFERS_MAX) this.kept.delete(this.kept.keys().next().value as string);
    return { id, expiresInMs: life, ...offered };
  }

  check(reply: RemoteAnswer): OfferCheck {
    const kept = this.kept.get(reply.offer);
    if (!kept || kept.expiresAt <= this.deps.now()) return { ok: false, error: EXPIRED };
    if (kept.requestId !== reply.requestId || kept.call !== reply.call) return { ok: false, error: NOT_THIS };
    const signs = kept.kind === 'always_ask' && reply.answer.choice !== 'deny';
    if (signs) {
      const refused = this.unsigned(reply, kept);
      if (refused) return { ok: false, error: refused };
    }
    return { ok: true, chatId: kept.chatId, signed: signs };
  }

  /** Why an always-ask allow is not proven by the phone's key, or null when it is. */
  private unsigned(reply: RemoteAnswer, kept: Kept): RemoteError | null {
    const key = this.deps.approvalKey;
    if (key === null) return PAIR_AGAIN;
    const fields = {
      linkId: this.deps.linkId,
      requestId: kept.requestId,
      call: kept.call,
      offerId: reply.offer,
      expiresAt: kept.expiresAt,
      nonce: kept.nonce,
      choice: reply.answer.choice,
    };
    return reply.sig !== null && verifyApproval(key, fields, reply.sig) ? null : NOT_VERIFIED;
  }
}
