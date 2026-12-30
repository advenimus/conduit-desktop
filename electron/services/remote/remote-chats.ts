/**
 * The host's chats as a paired phone sees them: what the chat link's requests reach. The app's
 * implementation (ipc/remote-chats.ts) goes through the same code as the desktop's own screens, for
 * the signed-in account only, and gives events as they are saved: scrubbed of secrets, reply text
 * whole, and each picture named without its data, which the phone asks for while it shows it.
 */

import type { Answer, AnswerResult, AnswerSource } from '../approval-queue.js';
import type { ChatImage, ChatProvider } from '../chats/chat-events.js';
import type { Submitted } from '../chats/chat-outbox.js';
import type { NamedChatEvent } from '../chats/chat-screenshots.js';
import type { ChatSettingChange, RemoteChatMark, RemoteChatStart } from './remote-request.js';
import type { RemoteChatSettings, RemoteChatState, RemoteNewChatModels } from './remote-chat-settings.js';
import type { ModeOption } from '../chats/approval-mode-words.js';
import type { HostUnlockState } from './host-state.js';
import type { PhoneWaiting } from './phone-queue.js';

/** A saved chat event as the phone gets it: a tool result's pictures only named. */
export type RemoteChatEvent = NamedChatEvent;

export type RemoteChatActivity = 'needs_you' | 'running' | 'paused' | 'idle';

export interface RemoteChatRow {
  /** Present only for a terminal chat: Conduit does not save it, and it opens only on the host. */
  readonly kind?: 'terminal';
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
  /** That scheduled chat's name, for the row's "From <name>" line; null when it is not a run, or the scheduled chat is gone. */
  readonly scheduleName: string | null;
  readonly ranLate: boolean;
  /** The chat's last reply ended in an error: a scheduled run's Failed. */
  readonly failed: boolean;
}

/** A question waiting on the user, as the phone shows it in Needs you. */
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
  /** A tag of the exact call asked about, keyed on this computer; an answer from the phone carries it back. */
  readonly call: string;
  /** The question card's title and Why line, as the desktop's card words them. */
  readonly title: string;
  readonly why: string;  /** The chat tool call the question is about (its `tool_call` event's id): the question opens on that row; null when it has none. */
  readonly toolCallId: string | null;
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
  readonly events: readonly RemoteChatEvent[];
  readonly live: boolean;
  readonly running: boolean;
}

export interface RemoteHostInfo extends HostUnlockState {
  readonly hostName: string;
  /** With the models and efforts New chat offers per provider, built by the desktop's own menu code. */
  readonly newChat: RemoteNewChatModels & {
    readonly providers: readonly ChatProvider[];
    /** What a new chat starts in unless the phone picks: the mode used last on this computer. */
    readonly approvalMode: string;
    /** The vaults a new chat can be limited to: those open now. */
    readonly vaults: ReadonlyArray<{ readonly id: string; readonly name: string }>;
    /** The approval modes in menu order, each with its name and hint. */
    readonly modes: readonly ModeOption[];
    /** What the start view suggests asking. */
    readonly examples: readonly string[];
    /** Why a chat cannot start on each provider yet; null when it can, or the host could not tell. */
    readonly blocked: Readonly<Record<ChatProvider, { readonly title: string } | null>>;
    /** 'off_settings': memory is off for every chat on this computer, so New chat offers no "Don't use memory". */
    readonly memory: 'on' | 'off_settings';
  };
}

/** A chat the search found, with the words around the match; `snippet` null when its title shows the match. */
export interface RemoteSearchHit {
  readonly chatId: string;
  readonly snippet: string | null;
}

/** What a phone with several hosts asks each one for, to build its Needs you section across them. */
export interface RemoteHostSummary extends HostUnlockState {
  readonly hostName: string;
  readonly needsYou: readonly RemoteQuestion[];
}

export interface RemoteChatWatch {
  /** The chat's events saved so far, oldest first. */
  readonly events: readonly RemoteChatEvent[];
  /** From now on, each event as it is saved, with its index; those saved since `events` was read come first. */
  listen(onEvent: (index: number, event: RemoteChatEvent) => void): void;
  /** Tells the chat's waiting messages now, in this call, and again on every change. Absent unless they were asked for. */
  listenQueue?(onList: (list: PhoneWaiting) => void): void;
  stop(): void;
}

/** A chat (or a scheduled chat, picture or session of one) the account cannot see, or that is not there. */
export class RemoteChatNotFound extends Error {
  constructor(message = 'This chat was not found.') {
    super(message);
    this.name = 'RemoteChatNotFound';
  }
}

/** A new chat while the host needs an unlock: chats would wait on its locked trusted vaults. */
export class RemoteNeedsUnlock extends Error {
  constructor() {
    super('This computer needs an unlock. Unlock its trusted vaults there to start a chat.');
    this.name = 'RemoteNeedsUnlock';
  }
}

export interface RemoteChats {
  /** `recheck`: run the provider checks again now rather than reuse a recent answer. */
  info(recheck?: boolean): Promise<RemoteHostInfo>;
  summary(): Promise<RemoteHostSummary>;
  list(): Promise<RemoteChatList>;
  /** Up to `limit` events ending before `before` (null: the end). */
  read(chatId: string, before: number | null, limit: number): Promise<RemoteChatPage>;
  send(chatId: string, text: string): Promise<void>;
  /** Sends the message, or adds it to those waiting while the chat works, as the desktop's window does; held ones go along. */
  submit(chatId: string, text: string): Promise<Submitted>;
  /** Takes a waiting message off the chat's list, as the desktop's Remove does. */
  queueRemove(chatId: string, messageId: string): Promise<void>;
  /** Stops the reply, if one runs, and sends a waiting message by itself, as the desktop's Send now does. */
  queueSendNow(chatId: string, messageId: string): Promise<Submitted>;
  /** Stops the reply running in an open chat, as the desktop's Stop does; nothing happens when none is running. */
  stop(chatId: string): Promise<void>;
  start(start: RemoteChatStart, text: string): Promise<{ chatId: string }>;
  /** What the chat's header, model button, approval mode, "Can reach" and paused banner show now. */
  settings(chatId: string): Promise<RemoteChatSettings & RemoteChatState>;
  /** Changes one of them on a chat open here, through the desktop's own checks. */
  change(chatId: string, change: ChatSettingChange): Promise<void>;
  /** `queue`: with the chat's waiting messages. */
  watch(chatId: string, queue?: boolean): Promise<RemoteChatWatch>;
  /** Carries a saved chat on with no new message, as the desktop's Continue does. */
  continue(chatId: string): Promise<void>;
  /** Names, pins or archives a chat, as the desktop's chat list does. */
  mark(chatId: string, mark: RemoteChatMark): Promise<void>;
  /** Shows a part a rewind hid again, as the desktop's Switch back does. */
  switchBack(chatId: string, part: string): Promise<void>;
  /** The account's chats holding every word of the query, as the desktop's chat search finds them. */
  search(query: string): Promise<readonly RemoteSearchHit[]>;
  /** Undo or Keep on a chat's memory note, and Not now on its offer card, through the desktop's own answers. */
  memoryUndo(chatId: string, noteId: string): Promise<void>;
  memoryKeep(chatId: string, noteId: string): Promise<void>;
  declineMemoryOffer(chatId: string, offerId: string): Promise<void>;
  /** One question still waiting on this account; null once it is answered, or when the account cannot see it. */
  question(requestId: string): Promise<RemoteQuestion | null>;
  /**
   * Answers a question through the desktop's own answer path, if the question still waiting under
   * that id is the exact call `call` names: 'call_changed' when it is not.
   */
  /** `by`: the phone that answered, and whether its key signed the answer. */
  answer(requestId: string, call: string, answer: Answer, by: AnswerSource): Promise<AnswerResult | 'call_changed'>;
  /** What rewinding an open chat to before the user's message would change, as the desktop's confirm step shows it. */
  rewindPlan(chatId: string, messageId: string): Promise<RemoteRewindPlan>;
  /** Rewinds an open chat through the desktop's own rewind; its sessions stay open unless `closeSessions`. */
  rewind(chatId: string, messageId: string, closeSessions: boolean): Promise<void>;
  /** One saved picture of a tool result, read from its encrypted file now; the host keeps no copy for the phone. */
  picture(chatId: string, index: number, image: number): Promise<RemotePicture>;
  /** The sessions the chat owns now. */
  sessions(chatId: string): Promise<readonly RemoteSessionRow[]>;
  /**
   * A picture of a session the chat owns, taken now: 'gone' once the chat no longer owns it (it ended,
   * or the user took it over), null when it has none to show yet. The caller already checked the
   * chat is the account's.
   */
  sessionPicture(chatId: string, sessionId: string, maxWidth: number): Promise<RemoteSessionPicture | 'gone' | null>;
}

/** What rewinding to before one of the user's messages changes; every text scrubbed of secrets. */
export interface RemoteRewindPlan {
  readonly text: string;
  readonly messages: number;
  readonly staysDone: ReadonlyArray<{ readonly id: string; readonly tool: string; readonly target: string | null; readonly summary: string | null; readonly outcome: string }>;
  /** The sessions opened after that point that are still open, which stay open unless closed with it. */
  readonly sessions: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

/** A saved picture as the phone gets it: the image, or why it is gone. */
export type RemotePicture = Extract<ChatImage, { kind: 'image' }> | Extract<ChatImage, { kind: 'removed' }>;

export type RemoteSessionKind = 'terminal' | 'screen' | 'web';

export interface RemoteSessionRow {
  readonly sessionId: string;
  readonly name: string;
  readonly kind: RemoteSessionKind;
}

/** A session's picture: a screen or page as a JPEG, or a terminal's screen as text scrubbed of secrets. */
export type RemoteSessionPicture =
  | { readonly kind: 'image'; readonly mediaType: 'image/jpeg'; readonly data: string; readonly width: number; readonly height: number }
  | { readonly kind: 'text'; readonly lines: readonly string[] };
