/**
 * When this computer tells its paired phones something by push, through the server: an agent needs
 * you (each question as it starts waiting) and, once answered, that it was, so the phone takes the
 * notification away; the agent replied (when a turn ends after a message the phone sent); the agent
 * is done (once, when a scheduled run's own reply ends; later turns in its chat push like any chat's).
 * The server only ever shows its three fixed texts.
 */

import type { ChatEvent } from '../chats/chat-events.js';

export type PhonePush =
  | { readonly hostId: string; readonly kind: 'needs' | 'answered'; readonly requestId: string }
  | { readonly hostId: string; readonly kind: 'replied' | 'done'; readonly chatId: string };

export interface PhonePushDeps {
  /** The host ids this computer's paired phones of the signed-in account know it by; none while it serves no phone. */
  hostIds(): readonly string[];
  send(push: PhonePush): void;
}

export interface PhonePushes {
  asked(requestId: string): void;
  answered(requestId: string): void;
  /** A paired phone sent a message to this chat, or started it. */
  phoneWrote(chatId: string): void;
  chatEvent(chatId: string, event: ChatEvent): void;
}

const REMEMBERED_MAX = 500;

/** A set that forgets its oldest entries past the bound. */
function boundedSet(): { add(v: string): void; take(v: string): boolean } {
  const items = new Set<string>();
  return {
    add(v) {
      items.delete(v);
      items.add(v);
      if (items.size > REMEMBERED_MAX) items.delete(items.values().next().value as string);
    },
    take: (v) => items.delete(v),
  };
}

export function phonePushes(deps: PhonePushDeps): PhonePushes {
  const told = boundedSet();
  const wrote = boundedSet();
  const runs = boundedSet();
  const send = (push: (hostId: string) => PhonePush): boolean => {
    const hosts = deps.hostIds();
    for (const hostId of hosts) deps.send(push(hostId));
    return hosts.length > 0;
  };
  return {
    asked(requestId) {
      if (send((hostId) => ({ hostId, kind: 'needs', requestId }))) told.add(requestId);
    },
    answered(requestId) {
      if (told.take(requestId)) send((hostId) => ({ hostId, kind: 'answered', requestId }));
    },
    phoneWrote(chatId) {
      wrote.add(chatId);
    },
    chatEvent(chatId, event) {
      if (event.type === 'scheduled_run') runs.add(chatId);
      if (event.type !== 'turn_ended') return;
      if (runs.take(chatId)) send((hostId) => ({ hostId, kind: 'done', chatId }));
      else if (wrote.take(chatId)) send((hostId) => ({ hostId, kind: 'replied', chatId }));
    },
  };
}
