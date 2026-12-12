/** The one set of home offers the app keeps per chat host (spec M4.9): what each chat was offered and what is held for it. */

import { randomUUID } from 'node:crypto';
import type { ChatEvent } from '../chats/chat-events.js';
import { HomeOffers, type OfferPast } from './memory-home-offer.js';

export interface OfferChatHost {
  note(chatId: string, event: ChatEvent): void;
  memoryOffer(chatId: string): OfferPast | null;
}

const offers = new WeakMap<OfferChatHost, HomeOffers>();

export function appHomeOffers(host: OfferChatHost): HomeOffers {
  let found = offers.get(host);
  if (!found) {
    found = new HomeOffers({ note: (chatId, event) => host.note(chatId, event), past: (chatId) => host.memoryOffer(chatId), newId: randomUUID });
    offers.set(host, found);
  }
  return found;
}
