/**
 * A chat with memory off (spec M4.7): the line its first message carries, the refusal every memory
 * tool gives, and the choice as a saved chat holds it. Pure: no Node or DOM imports, so the window
 * shares the wording.
 */

import type { ChatEvent } from '../chats/chat-events.js';

export const MEMORY_OFF_LINE = 'Context from Conduit: memory is off in this chat.';
export const MEMORY_OFF_REFUSAL = 'Memory is off in this chat.';
export const MEMORY_OFF_CODE = 'MEMORY_OFF';
export const MEMORY_OFF_TAG = 'Memory off';
export const CONDUIT_CHATS_ONLY_CODE = 'CONDUIT_CHATS_ONLY';
export const CONDUIT_CHATS_ONLY = 'Memory works in Conduit chats only.';

export interface MemoryRefusal {
  code: string;
  message: string;
}

/** Whether the caller of a memory tool may use it: a Conduit chat, then memory on for that chat, in that order. */
export function memoryRefusal({ conduitChat, memoryOff }: { conduitChat: boolean; memoryOff: boolean }): MemoryRefusal | null {
  if (!conduitChat) return { code: CONDUIT_CHATS_ONLY_CODE, message: CONDUIT_CHATS_ONLY };
  return memoryOff ? { code: MEMORY_OFF_CODE, message: MEMORY_OFF_REFUSAL } : null;
}

/** Whether a saved chat was started with memory off; the choice never changes, so any event says it. */
export function savedMemoryOff(events: readonly ChatEvent[]): boolean {
  return events.some((event) => event.type === 'memory_off');
}
