// The chat IPC over the real chat host and queue, with a provider a test plays by hand: what the
// window sends goes through the same handlers as in the app.

import { vi } from 'vitest';
import { FakeIpc } from './sync-fakes.js';
import { registerChatHandlers, type ChatIpcDeps } from '../chats.js';
import { ChatHost, type ChatHostOptions, type Handover, type ProviderChat, type ProviderChatPorts } from '../../services/chats/chat-host.js';
import { isSavedEvent, type ChatEvent, type ChatEventEnvelope, type WaitingList } from '../../services/chats/chat-events.js';
import type { SavedChats } from '../../services/chats/saved-chats.js';

export const CHAT = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const VIEWER = 'user-1';

export const DONE: ChatEvent = { type: 'turn_ended', outcome: 'done' };
export const FAILED: ChatEvent = { type: 'turn_ended', outcome: 'error', message: 'Claude could not finish this reply' };

export class FakeProvider implements ProviderChat {
  /** A reply runs. */
  replying = false;
  /** It has a message it did not take yet. */
  private taking = false;
  closed = false;
  interrupted = 0;
  suspended = 0;
  /** Its process stopped, until the next message starts one. */
  asleep = false;
  /** Every message whose reply started, as the agent got it. */
  readonly sent: string[] = [];
  /** The next send waits for this, as one does while a provider starts up. */
  startUp: Promise<void> | null = null;
  refusal: Error | null = null;
  /** Takes a message although the user stopped it on its way, as when Stop comes a moment too late. */
  ignoresStop = false;
  /** Messages it took although their Stop came first. */
  readonly tooLate: string[] = [];
  /** The next send settles only after this, although its reply already started. */
  settles: Promise<void> | null = null;
  /** What Stop makes the provider say; null: nothing yet. */
  onStop: ChatEvent | null = FAILED;

  constructor(
    readonly emit: (event: ChatEvent) => void,
    /** What a real provider asks as a step of its reply ends. */
    readonly beginHandover: () => Handover | null = () => null,
    readonly takesMidReply: (able: boolean) => void = () => {},
  ) {}

  /** What the provider's own history holds, by the handover's id. */
  history: { has(id: string): boolean } = new Set<string>();

  /** As the real ones, from the start of a send on, before the agent has the message. */
  get running(): boolean {
    return this.replying || this.taking;
  }

  set running(replying: boolean) {
    this.replying = replying;
  }

  async send(text: string, _ownWords?: string, stopped?: AbortSignal): Promise<void> {
    this.taking = !this.closed;
    try {
      await this.take(text, stopped);
    } finally {
      this.taking = false;
    }
    await this.settles;
  }

  private async take(text: string, stopped?: AbortSignal): Promise<void> {
    await this.startUp;
    if (!this.ignoresStop) stopped?.throwIfAborted();
    if (this.refusal) throw this.refusal;
    if (this.replying) throw new Error('Wait for the reply before sending another message.');
    if (stopped?.aborted) this.tooLate.push(text);
    this.sent.push(text);
    // As Codex, when a turn starts in the moment its chat closed: it has the message, and shows and runs nothing.
    if (this.closed) return;
    this.replying = true;
    this.taking = false;
    this.asleep = false;
    this.emit({ type: 'user_message', text, id: `m-${this.sent.length}` });
  }

  /** The reply ends. Codex says so before it counts as free; `late` plays that. */
  end(event: ChatEvent = DONE, { late = false } = {}): void {
    if (!late) this.replying = false;
    this.emit(event);
    this.replying = false;
  }

  async interrupt(): Promise<void> {
    this.interrupted += 1;
    if (this.replying && this.onStop) this.end(this.onStop);
  }

  suspend(): void {
    this.suspended += 1;
    this.asleep = true;
  }

  async rewind(): Promise<void> {}
  async switchBack(): Promise<void> {}

  close(): void {
    this.closed = true;
    this.replying = false;
    this.taking = false;
  }
}

export function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

/** Lets every promise already settled run on. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
}

export function world(options: Partial<ChatHostOptions> = {}) {
  const published: ChatEventEnvelope[] = [];
  const providers: FakeProvider[] = [];
  const listeners: Array<(event: ChatEvent) => void> = [];
  /** How a saved chat opens again: after `wait`, unless refused; `startUp` and `sendRefusal` hold up and refuse its messages, and `holds` answers whether it has one. */
  const opening = { wait: null as Promise<void> | null, refusal: null as Error | null, sendRefusal: null as Error | null, startUp: null as Promise<void> | null, holds: null as ((id: string) => Promise<boolean>) | null };
  const events = () => published.map((p) => p.event).filter(isSavedEvent);
  const make = (emit: (event: ChatEvent) => void, ports?: ProviderChatPorts) => {
    const provider = new FakeProvider(emit, ports?.beginHandover, ports?.takesMidReply);
    providers.push(provider);
    return provider;
  };
  const host = new ChatHost(
    { claude: (_id, emit, _options, ports) => make(emit, ports) },
    (envelope) => {
      published.push(envelope);
      if (isSavedEvent(envelope.event)) for (const listener of listeners) listener(envelope.event);
    },
    () => CHAT,
    () => {},
    {
      claude: async (_id, emit, _options, ports) => {
        await opening.wait;
        if (opening.refusal) throw opening.refusal;
        const provider = make(emit, ports);
        provider.refusal = opening.sendRefusal;
        provider.startUp = opening.startUp;
        if (opening.holds) Object.assign(provider, { holdsMessage: opening.holds });
        return provider;
      },
    },
    { now: () => 0, closeSessions: async () => {}, ...options },
  );
  const sees = vi.fn(async () => false);
  const saved = {
    sees,
    // As the real store: a chat the account cannot see reads as none.
    read: vi.fn(async () => (await sees()) ? {
      header: { chatId: CHAT, provider: 'claude' as const, ownerId: VIEWER, createdAt: 1 },
      events: [{ type: 'conversation' as const, id: 'session-1', model: null }, ...events()],
      skipped: 0,
    } : null),
    begin: vi.fn(),
    remove: vi.fn(async () => true),
  };
  const deps = { host, saved: saved as unknown as SavedChats, viewerId: () => VIEWER, removeWorkFolder: () => {} } as unknown as ChatIpcDeps;
  const ipc = new FakeIpc();
  registerChatHandlers(deps, ipc);
  const provider = () => providers[providers.length - 1];
  const says = (text: string) => ipc.invoke('chat_send', { chatId: CHAT, text });
  /** A chat with the reply to `text` running. */
  const replying = async (text = 'Check the backups') => {
    host.start('claude');
    await says(text);
    return provider();
  };
  const waiting = async () => (await ipc.invoke('chat_queue_list', { chatId: CHAT })) as WaitingList;
  /** The list as the window reads it: each message's words and state. */
  const list = async () => {
    const { held, messages } = await waiting();
    return { held, messages: messages.map((m) => [m.text, m.state]) };
  };
  const idOf = async (text: string) => (await waiting()).messages.find((m) => m.text === text)!.id;
  return { onEvent: (listener: (event: ChatEvent) => void) => void listeners.push(listener), list, idOf, opening, host, ipc, deps, saved, published, providers, provider, events, says, replying };
}
