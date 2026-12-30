// What the agent is told ahead of the user's words, and the user's words the chat shows in their
// place: the context and memories before a chat's first message, and Conduit's own note when a chat
// carries on.

import { memoryBlock, type BlockMemories } from '../memory/memory-block.js';
import { MEMORY_OFF_LINE } from '../memory/memory-off.js';
import { contextLabel, withContext, type ChatContext } from './chat-context.js';
import type { ChatEvent } from './chat-events.js';
import type { ProviderChat } from './provider-chat.js';

/** What waits for the chat's first message (a context, its memories), and that message as the provider got it once sent. */
interface FirstMessage {
  context: ChatContext | null;
  /** The memory block, once loaded: loaded at the first send, kept should that send fail. */
  memories: { block: string | null } | null;
  sent: { asSent: string; text: string } | null;
}

/** What a quiet chat keeps of it. */
export interface KeptAhead {
  /** The context the chat was started with, told again after a rewind to before the first message. */
  readonly context: ChatContext | null;
  /** A first message still to send, with what goes ahead of it. */
  readonly first: FirstMessage | null;
}

/** A message Conduit sends for the user, shown as the user's own words with a label. */
export interface ShownAs {
  readonly asSent: string;
  readonly text: string;
  readonly context: string;
}

export interface ToldAheadDeps {
  memoryOff(chatId: string): boolean;
  /** The memories a chat gets; null when chats get none. */
  memories(chatId: string): BlockMemories | null;
  /** Records an event of the chat, with its first one while a new chat is quiet. */
  record(chatId: string, event: ChatEvent): void;
}

const UNREADABLE: BlockMemories = { vaults: [], count: 0, leftOut: 0, locked: 0, unreadable: 0, failed: true };

const untold = (context: ChatContext | null): FirstMessage => ({ context, memories: null, sent: null });

export class ToldAhead {
  private readonly firsts = new Map<string, FirstMessage>();
  private readonly contexts = new Map<string, ChatContext>();
  private readonly notes = new Map<string, ShownAs>();

  constructor(private readonly deps: ToldAheadDeps) {}

  start(chatId: string, context: ChatContext | null): void {
    this.restore(chatId, { context, first: untold(context) });
  }

  restore(chatId: string, { context, first }: KeptAhead): void {
    if (context) this.contexts.set(chatId, context);
    if (first) this.firsts.set(chatId, { ...first, sent: null });
  }

  kept(chatId: string): KeptAhead {
    return { context: this.contexts.get(chatId) ?? null, first: this.firsts.get(chatId) ?? null };
  }

  /** The chat went back to before its first message: the next one is told everything again. */
  again(chatId: string): void {
    this.firsts.set(chatId, untold(this.contexts.get(chatId) ?? null));
  }

  /** Shows the message sent as `asSent` as the user's own words instead, until the returned function is called. */
  showAs(chatId: string, note: ShownAs): () => void {
    this.notes.set(chatId, note);
    return () => {
      if (this.notes.get(chatId) === note) this.notes.delete(chatId);
    };
  }

  forget(chatId: string): void {
    this.firsts.delete(chatId);
    this.contexts.delete(chatId);
    this.notes.delete(chatId);
  }

  /** Hands the message to the provider, the chat's first one with what it is told ahead of it. */
  async deliver(chatId: string, chat: ProviderChat, text: string, stopped?: AbortSignal): Promise<void> {
    const first = this.firsts.get(chatId);
    if (!first) return chat.send(text, text, stopped);
    const block = this.memoryBlockOf(chatId, first);
    const own = first.context ? withContext(first.context, text) : text;
    const asSent = block === null ? own : `${block}\n\n${own}`;
    if (asSent === text) {
      this.firsts.delete(chatId);
      return chat.send(text, text, stopped);
    }
    first.sent = { asSent, text };
    try {
      await chat.send(asSent, text, stopped);
    } finally {
      first.sent = null;
    }
  }

  /** A message as the user wrote it, with the label of what was told ahead of it; a first message is then told. */
  shown(chatId: string, event: ChatEvent): ChatEvent {
    const note = this.notes.get(chatId);
    if (event.type === 'user_message' && note && event.text === note.asSent) {
      this.notes.delete(chatId);
      return { ...event, text: note.text, context: note.context };
    }
    const first = this.firsts.get(chatId);
    if (event.type !== 'user_message' || !first?.sent || event.text !== first.sent.asSent) return event;
    this.firsts.delete(chatId);
    return { ...event, text: first.sent.text, ...(first.context ? { context: contextLabel(first.context) } : {}) };
  }

  /** Loads the chat's memories once and tells the chat how many it got; a failure gives none, and says so. */
  private memoryBlockOf(chatId: string, first: FirstMessage): string | null {
    if (this.deps.memoryOff(chatId)) return MEMORY_OFF_LINE;
    if (first.memories) return first.memories.block;
    let loaded: BlockMemories | null;
    try {
      loaded = this.deps.memories(chatId);
    } catch (err) {
      console.warn('[chats] could not read memories for a new chat', { name: err instanceof Error ? err.name : 'Error' });
      loaded = UNREADABLE;
    }
    if (loaded === null) return null;
    first.memories = { block: memoryBlock(loaded) };
    if (first.memories.block !== null) {
      const { count, leftOut, locked, unreadable, unreadVaults, failed } = loaded;
      this.deps.record(chatId, {
        type: 'memories_loaded', count, locked, unreadable, ...(leftOut > 0 ? { leftOut } : {}), ...(unreadVaults ? { unreadVaults } : {}), ...(failed ? { failed } : {}),
      });
    }
    return first.memories.block;
  }
}
