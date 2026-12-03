/**
 * The host's chats as a paired phone sees them: what the chat link's requests reach. The app's
 * implementation (ipc/remote-chats.ts) goes through the same code as the desktop's own screens, for
 * the signed-in account only, and gives events as they are saved: scrubbed of secrets, reply text
 * whole, no pictures.
 */

import type { ChatEvent, ChatProvider } from '../chats/chat-events.js';
import type { RemoteChatStart } from './remote-request.js';

export type RemoteChatActivity = 'needs_you' | 'running' | 'paused' | 'idle';

export interface RemoteChatRow {
  readonly chatId: string;
  readonly provider: ChatProvider;
  readonly title: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly pinned: boolean;
  readonly archived: boolean;
  readonly activity: RemoteChatActivity;
  /** Questions waiting on the user in this chat. */
  readonly questions: number;
  /** The scheduled chat this chat is a run of; null for one the user started. */
  readonly scheduleId: string | null;
  readonly ranLate: boolean;
}

/** A question waiting on the user, as the phone shows it in Needs you. Answering it is not part of this link yet. */
export interface RemoteQuestion {
  readonly requestId: string;
  readonly kind: 'normal' | 'always_ask';
  readonly choices: readonly string[];
  readonly vault: { readonly id: string; readonly name: string };
  readonly agentName: string | null;
  readonly selfDeclared: boolean;
  readonly chat: { readonly id: string; readonly name: string } | null;
  readonly mode: string | null;
  readonly detail: unknown;
}

export interface RemoteChatList {
  readonly chats: readonly RemoteChatRow[];
  readonly needsYou: readonly RemoteQuestion[];
}

export interface RemoteChatPage {
  readonly chatId: string;
  readonly provider: ChatProvider;
  /** Events in the chat so far. */
  readonly total: number;
  /** The index of the first event in `events`. */
  readonly from: number;
  readonly events: readonly ChatEvent[];
  readonly live: boolean;
  readonly running: boolean;
}

export interface RemoteHostInfo {
  readonly hostName: string;
  readonly newChat: {
    readonly providers: readonly ChatProvider[];
    /** What a new chat starts in unless the phone picks: the mode used last on this computer. */
    readonly approvalMode: string;
    /** The vaults a new chat can be limited to: those open now. */
    readonly vaults: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  };
}

export interface RemoteChatWatch {
  /** The chat's events saved so far, oldest first. */
  readonly events: readonly ChatEvent[];
  /** From now on, each event as it is saved, with its index; those saved since `events` was read come first. */
  listen(onEvent: (index: number, event: ChatEvent) => void): void;
  stop(): void;
}

/** A chat the account cannot see, or that is not there. */
export class RemoteChatNotFound extends Error {
  constructor() {
    super('This chat was not found.');
    this.name = 'RemoteChatNotFound';
  }
}

export interface RemoteChats {
  info(): Promise<RemoteHostInfo>;
  list(): Promise<RemoteChatList>;
  /** Up to `limit` events ending before `before` (null: the end). */
  read(chatId: string, before: number | null, limit: number): Promise<RemoteChatPage>;
  send(chatId: string, text: string): Promise<void>;
  start(start: RemoteChatStart, text: string): Promise<{ chatId: string }>;
  watch(chatId: string): Promise<RemoteChatWatch>;
}
