/**
 * The offer to keep memories about the user in a small personal vault (spec M4.9): the card in the
 * chat, the saves held until the vault exists, and the refusal the agent reads in the meantime.
 */

import type { ChatEvent } from '../chats/chat-events.js';
import { MemoryError, NO_MEMORY_HOME_CODE, NO_MEMORY_HOME_MESSAGE } from './memory-reach.js';
import { HOME_OFFER_NAME, type MemoryEditor } from './memory-model.js';
import type { SaveInput } from './memory-store.js';

export { HOME_OFFER_NAME };

/** Saves held for one card; the agent's own limit on saves is lower. */
const MAX_WAITING = 5;

export interface WaitingSave {
  readonly input: SaveInput;
  readonly editor: MemoryEditor;
}

export type OfferStatus = 'open' | 'declined' | 'created';

/** The chat's card as its saved events show it. */
export interface OfferPast {
  readonly id: string;
  readonly status: OfferStatus;
}

/** `asked`: a card was just put in the chat; `waiting`: one is open and holds the save; `closed`: no card holds it. */
export type OfferAnswer = 'asked' | 'waiting' | 'closed';

export interface HomeOfferDeps {
  note(chatId: string, event: ChatEvent): void;
  /** The chat's card from its saved events, so a restart changes nothing. */
  past(chatId: string): OfferPast | null;
  newId(): string;
}

interface ChatOffer {
  readonly id: string;
  status: OfferStatus;
  waiting: WaitingSave[];
}

const NOT_HERE = 'That offer is not in this chat any more.';
const ANSWERED = 'That offer was already answered.';

const ASKED = " Conduit has asked the user, in this chat, whether to create a small personal vault for memories about them. If they agree, this memory is saved then.";

/** The refusal for a save that needs the memory home when there is none. */
export function noHomeRefusal(answer: OfferAnswer): MemoryError {
  return new MemoryError(NO_MEMORY_HOME_CODE, answer === 'closed' ? NO_MEMORY_HOME_MESSAGE : `${NO_MEMORY_HOME_MESSAGE}${ASKED}`);
}

export class HomeOffers {
  private readonly chats = new Map<string, ChatOffer>();

  constructor(private readonly deps: HomeOfferDeps) {}

  /** A save found no memory home. The first one in a chat puts the card there. */
  refused(chatId: string, save: WaitingSave): OfferAnswer {
    const offer = this.offerOf(chatId);
    if (offer === null) {
      const id = this.deps.newId();
      this.chats.set(chatId, { id, status: 'open', waiting: [save] });
      this.deps.note(chatId, { type: 'memory_home_offered', id });
      return 'asked';
    }
    if (offer.status !== 'open' || offer.waiting.length >= MAX_WAITING) return 'closed';
    offer.waiting.push(save);
    return 'waiting';
  }

  /** Not now: no card for the rest of the chat, and nothing held. */
  decline(chatId: string, offerId: string): void {
    const offer = this.openOffer(chatId, offerId);
    offer.status = 'declined';
    offer.waiting = [];
    this.deps.note(chatId, { type: 'memory_home_answered', id: offerId, answer: 'declined' });
  }

  /**
   * The vault is made. `home` makes it the memory home (the card stays open when that throws); then
   * each held save is landed by `land`, in order. One that fails goes to `failed` and the rest go on.
   */
  created(chatId: string, offerId: string, steps: { home(): void; land(save: WaitingSave): void; failed?(save: WaitingSave, error: unknown): void }): void {
    const offer = this.openOffer(chatId, offerId);
    steps.home();
    const held = offer.waiting;
    offer.status = 'created';
    offer.waiting = [];
    this.deps.note(chatId, { type: 'memory_home_answered', id: offerId, answer: 'created' });
    for (const save of held) {
      try {
        steps.land(save);
      } catch (error) {
        steps.failed?.(save, error);
      }
    }
  }

  private offerOf(chatId: string): ChatOffer | null {
    const known = this.chats.get(chatId);
    if (known) return known;
    const past = this.deps.past(chatId);
    if (past === null) return null;
    const offer: ChatOffer = { id: past.id, status: past.status, waiting: [] };
    this.chats.set(chatId, offer);
    return offer;
  }

  private openOffer(chatId: string, offerId: string): ChatOffer {
    const offer = this.offerOf(chatId);
    if (offer === null || offer.id !== offerId) throw new Error(NOT_HERE);
    if (offer.status !== 'open') throw new Error(ANSWERED);
    return offer;
  }
}
