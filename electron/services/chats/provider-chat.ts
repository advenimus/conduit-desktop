// One chat on one provider, as the chat host runs it: what a provider implements, and what the host
// offers it in return.

import type { ChatEffort } from './chat-effort.js';
import type { ChatEvent } from './chat-events.js';
import type { ChatLines } from './chat-lines.js';

/**
 * What waits in a chat, given to its provider to put into the reply that runs. The provider settles it
 * once: `read` when it saw that the agent has it, `notRead` when it took it back or it never arrived,
 * `unsure` when it cannot tell. Settle it as soon as that is known, before the reply's `turn_ended`
 * where possible: until then nothing else goes out, a `turn_ended` is held back, and the chat counts
 * as working. After a Stop it still has to be settled.
 *
 * A provider that can neither tell nor take back a message as the reply ends may let it run as a turn of
 * its own: `running` then stays true, and one `turn_ended` follows for the reply and that turn together.
 */
export interface Handover {
  /** A UUID of its own, to know the message by in the provider's history. */
  readonly id: string;
  /** Every waiting message, in order, as the one message the agent gets. */
  readonly text: string;
  read(): void;
  notRead(): void;
  unsure(): void;
}

/** What the host offers each provider chat, beside the options it starts with. */
export interface ProviderChatPorts {
  /**
   * Asked when a step of the running reply ended and the agent can take a message without losing what
   * it writes. Null when nothing may go: nothing waits, it is held, the reply is being stopped, or an
   * earlier handover is not settled.
   */
  beginHandover(): Handover | null;
  /**
   * Told whether the agent can read what waits during a reply, when the provider learns it and each time
   * it changes; until then, and where it cannot, the user reads that it goes after the reply.
   */
  takesMidReply(able: boolean): void;
}

/** One chat on one provider. Implemented per provider; emits ChatEvents through the factory's emit. */
export interface ProviderChat {
  /**
   * Sends the user's message; rejects with a message for the user when the chat cannot take it. It
   * settles once the provider took the message, never waiting for the reply, which arrives as events
   * and can wait on the user for as long as it takes. `ownWords` is what the user typed, without any
   * context Conduit put ahead of it. A send that did not start a reply must reject, and must not have
   * emitted its `user_message`: the text is then kept for the user. `stopped` aborts when the user
   * stops while the message is on its way (the provider starts up, takes a model change, opens its
   * conversation): check it after every wait, last just before the provider gets the message, and reject.
   */
  send(text: string, ownWords?: string, stopped?: AbortSignal): Promise<void>;
  /**
   * Whether the agent has what it was handed as `handoverId`, as the provider's own history says. Asked
   * as a saved chat opens again, before anything is sent; rejects when that cannot be told now. Absent
   * when the provider keeps no history to look in.
   */
  holdsMessage?(handoverId: string): Promise<boolean>;
  /**
   * Stops the running reply, if any, and everything the provider was handed for it. Whatever the provider
   * answers, the reply's one `turn_ended`, or `ended`, follows within seconds, with `running` false, and
   * from then on nothing of it runs, a handed over message as a turn of its own included; a process that
   * does not confirm the stop is ended for that. It can settle before that end is told.
   */
  interrupt(): Promise<void>;
  /** Ends the provider process and anything the chat holds. */
  close(): void;
  /**
   * Stops the provider process of a chat with no reply running, keeping the chat: the next message
   * starts it again on the same conversation. Absent when the provider keeps nothing per chat.
   */
  suspend?(): void;
  /** A reply is in flight. */
  readonly running: boolean;
  /** Changes the model from the next message on; a reply that runs finishes on the model it started on. */
  setModel?(model: string): Promise<void>;
  /** Changes the effort for the next replies; null goes back to the provider's default. Absent when the provider keeps a chat at the effort it started with. */
  setEffort?(effort: ChatEffort | null): Promise<void>;
  /**
   * Makes the agent remember only what came before the user's message `messageId`, keeping what it
   * remembered so far as the hidden part `part`, to switch back to. Absent when the provider cannot rewind.
   */
  rewind?(messageId: string, part: string): Promise<void>;
  /** Makes the agent remember the hidden part `part` again, keeping what it remembered so far in its place. */
  switchBack?(part: string): Promise<void>;
}

export interface ProviderChatOptions {
  /** The model to start on; null leaves the choice to the provider. */
  model: string | null;
  /** The effort to start at; absent or null leaves the choice to the provider. */
  effort?: ChatEffort | null;
}

export type ProviderChatFactory = (chatId: string, emit: (event: ChatEvent) => void, options: ProviderChatOptions, ports?: ProviderChatPorts) => ProviderChat;

/** Where a saved chat picks up: its provider's conversation id and model, from its last `conversation` event. */
export interface ProviderChatResume {
  conversationId: string;
  model: string | null;
  /** The effort it was last at; absent: the provider's default. */
  effort?: ChatEffort;
  /** The saved chat's lines: what the agent remembers now and what each hidden part keeps. */
  lines?: ChatLines;
  /** The chat's first message as the user wrote it, which names the chat in its questions. */
  firstMessage?: string | null;
}

/** Opens a saved chat's conversation again with the provider; rejects with a message for the user when it cannot. */
export type ProviderChatResumer = (chatId: string, emit: (event: ChatEvent) => void, resume: ProviderChatResume, ports?: ProviderChatPorts) => Promise<ProviderChat>;
