// A chat's waiting messages as a paired phone gets them: always the whole list, each text as it was
// scrubbed when it was typed, scrubbed again like every other text for a phone (a vault may have opened
// or locked since), and withheld rather than left out when it could not be checked.
// Taking a message back into the phone's box gives it the words shown there, so a message whose words
// changed on the way can only be edited at the computer.

import type { WaitingMessage } from '../chats/chat-events.js';
import type { SafeWaitingList } from '../chats/chat-queue.js';
import { PAGE_EVENTS_MAX_BYTES, phoneSized, WITHHELD } from './phone-sized.js';

export interface PhoneWaitingMessage {
  readonly id: string;
  readonly text: string;
  readonly state: WaitingMessage['state'];
  readonly needsEdit: boolean;
  /** The text is the message's own, whole, and nobody is sending it. */
  readonly editable: boolean;
}

export interface PhoneWaiting {
  readonly held: boolean;
  /** The agent reads them after its current step, not only after the reply. */
  readonly midReply: boolean;
  readonly messages: readonly PhoneWaitingMessage[];
}

/** `clean` scrubs a text for the phone; it may throw. */
export function phoneWaiting(list: SafeWaitingList, clean: (text: string) => string, maxBytes: number = PAGE_EVENTS_MAX_BYTES): PhoneWaiting {
  const checked = (text: string): string => {
    try {
      return clean(text);
    } catch {
      return WITHHELD;
    }
  };
  const rows = list.messages.map(({ id, text, state, needsEdit, masked }) => ({ id, text: checked(text), state, needsEdit: needsEdit === true, editable: state !== 'sending' && !masked }));
  const sized = phoneSized(rows, maxBytes);
  return {
    held: list.held,
    midReply: list.midReply === true,
    messages: sized.map((row, i) => ({ ...row, editable: row.editable && row.text === list.messages[i].text })),
  };
}
