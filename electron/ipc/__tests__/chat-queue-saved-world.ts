// The chat IPC, host, queue and recorder over the real saved chats in a folder, with a provider a
// test plays by hand. Opening the same folder again is a restart; a copy of the folder taken at any
// moment is what a crash at that moment leaves.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FakeIpc } from './sync-fakes.js';
import { FakeProvider } from './chat-queue-world.js';
import { registerChatHandlers, type ChatIpcDeps } from '../chats.js';
import { ChatHost, type ProviderChat, type ProviderChatPorts } from '../../services/chats/chat-host.js';
import type { ChatEvent, ChatProvider, WaitingList } from '../../services/chats/chat-events.js';
import type { ChatApprovals } from '../../services/chats/chat-approvals.js';
import { savedWaiting } from '../../services/chats/chat-queue-file.js';
import { chatRecorder } from '../../services/chats/chat-recorder.js';
import { savedResume } from '../../services/chats/saved-resume.js';
import { savedEventTap } from '../../services/chats/saved-event-tap.js';
import { createSavedChats } from '../../services/chats/saved-chats.js';
import { fakeSecureStore } from '../../services/secure-store/__tests__/fake-secure-store.js';

export const CHAT = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
export const VIEWER = 'user-1';

const made: string[] = [];

export function newFolder(): string {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chat-queue-')), 'saved');
  made.push(path.dirname(dir));
  return dir;
}

export function removeFolders(): void {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
}

/** A provider that can look a message up in its own history, as Claude and Codex can. */
class SavedProvider extends FakeProvider {
  lookUp = async (has: boolean): Promise<boolean> => has;

  async holdsMessage(id: string): Promise<boolean> {
    return this.lookUp(await this.history.has(id));
  }
}

export interface AppOptions {
  dir?: string;
  secureStore?: ReturnType<typeof fakeSecureStore>;
  usable?: boolean;
  scrub?: () => ((text: string) => string) | null;
  /** The ids the provider's own history holds. */
  history?: { has(id: string): boolean };
  /** A chat opened again waits for this first. */
  opens?: Promise<void>;
  /** Refuses the first message of a chat opened again. */
  sendRefusal?: Error;
  provider?: ChatProvider;
  rules?: ChatApprovals;
  /** false: a new chat does not name its conversation at once. */
  names?: boolean;
  /** A chat with no reply for a while keeps nothing here, and opens again from its saved record. */
  goesQuiet?: boolean;
}

export function app(options: AppOptions = {}) {
  const dir = options.dir ?? newFolder();
  const secureStore = options.secureStore ?? fakeSecureStore();
  const { provider: name = 'claude' } = options;
  const viewer = { id: VIEWER as string | null };
  const scrub = { fn: options.scrub ?? (() => null) };
  let clock = 1000;
  const saved = createSavedChats({ secureStore, storeUsable: async () => options.usable ?? true, dir: () => dir, now: () => (clock += 1) });
  const tap = savedEventTap(saved);
  const recorder = chatRecorder({ store: () => tap.store, ownerId: () => viewer.id, scrub: () => scrub.fn(), now: () => clock });
  const providers: FakeProvider[] = [];
  /** The provider's own waits as a saved chat opens, for a test to hold. */
  const opener = {
    open: async (): Promise<void> => {},
    lookUp: async (has: boolean): Promise<boolean> => has,
  };
  const make = (emit: (event: ChatEvent) => void, ports?: ProviderChatPorts): ProviderChat => {
    const provider = new SavedProvider(emit, ports?.beginHandover, ports?.takesMidReply);
    provider.history = options.history ?? new Set();
    provider.lookUp = (has) => opener.lookUp(has);
    providers.push(provider);
    return provider;
  };
  const host = new ChatHost(
    {
      [name]: (_id: string, emit: (event: ChatEvent) => void, _options: unknown, ports?: ProviderChatPorts) => {
        const provider = make(emit, ports);
        // Names its conversation at once, so the chat can continue on it.
        if (options.names !== false) queueMicrotask(() => emit({ type: 'conversation', id: 'session-1', model: null }));
        return provider;
      },
    },
    (envelope) => void recorder.record(envelope),
    () => CHAT,
    recorder.started,
    {
      [name]: async (_id: string, emit: (event: ChatEvent) => void, _resume: unknown, ports?: ProviderChatPorts) => {
        await options.opens;
        await opener.open();
        const provider = make(emit, ports);
        providers[providers.length - 1].refusal = options.sendRefusal ?? null;
        return provider;
      },
    },
    { now: () => 0, closeSessions: async () => {}, ...(options.goesQuiet ? { reopen: (chatId: string) => savedResume(tap.store, chatId, viewer.id) } : {}), waiting: savedWaiting({ store: () => tap.store, scrub: () => scrub.fn() }) },
    options.rules,
  );
  const deps = { host, saved: tap.store, recorder, viewerId: () => viewer.id, scrub: () => scrub.fn(), removeWorkFolder: () => {}, autoDeleteDays: () => 0, now: () => clock } as unknown as ChatIpcDeps;
  const ipc = new FakeIpc();
  registerChatHandlers(deps, ipc);
  const ask = (channel: string, args: Record<string, unknown> = {}) => ipc.invoke(channel, { chatId: CHAT, ...args });
  const says = (text: string) => ask('chat_send', { text });
  const waiting = async () => (await ask('chat_queue_list')) as WaitingList;
  const list = async () => {
    const { held, messages } = await waiting();
    return { held, messages: messages.map((m) => [m.text, m.state]) };
  };
  return {
    dir,
    secureStore,
    host,
    ipc,
    deps,
    saved: tap.store,
    onSaved: tap.onSaved,
    recorder,
    viewer,
    scrub,
    providers,
    opener,
    provider: () => providers[providers.length - 1],
    ask,
    says,
    waiting,
    list,
    idOf: async (text: string) => (await waiting()).messages.find((m) => m.text === text)!.id,
    /** A chat with the reply to `text` running. */
    replying: async (text = 'Check the backups') => {
      host.start(name);
      await says(text);
      return providers[providers.length - 1];
    },
    /** The user's messages as the saved record holds them. */
    said: async () => {
      const chat = await tap.store.read(CHAT, viewer.id);
      return (chat?.events ?? []).flatMap((e) => (e.type === 'user_message' ? [e.text] : []));
    },
    /** Every job asked of the store so far is done. */
    written: () => tap.store.status(),
    /** The app started again on the same folder. */
    restart: (again: Omit<AppOptions, 'dir' | 'secureStore'> = {}) => app({ dir, secureStore, provider: name, ...again }),
  };
}
