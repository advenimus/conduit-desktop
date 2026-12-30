/**
 * What a paired phone may ask of this computer over its chat link, read from one message. The list is
 * closed: anything else is refused by name, so a phone can never take over a session or change a
 * schedule here through this link. What a request asks for is then checked by the same code the
 * desktop's own screens go through (ipc/remote-chats.ts); an answer to a question is read as the
 * desktop reads one, and what binds it to its question is checked by remote-approvals.ts.
 */

import { parseAnswer } from '../approval-queue.js';
import type { RemoteAnswer } from './remote-approvals.js';

export const REMOTE_PROTOCOL = 1;
export const READ_LIMIT_DEFAULT = 50;
export const READ_LIMIT_MAX = 200;
const ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const CHAT_ID_MAX = 100;
const REQUEST_ID_MAX = 100;
const BINDING_MAX = 128;

export type RemoteErrorCode =
  | 'bad_request'
  | 'unknown_request'
  | 'unsupported_version'
  | 'not_found'
  | 'refused'
  | 'failed'
  | 'already_answered'
  | 'expired'
  | 'not_verified'
  // Host states and the paid gate.
  | 'needs_unlock'
  | 'plan_needed';

export interface RemoteError {
  readonly code: RemoteErrorCode;
  readonly message: string;
}

/** What a phone chose for a new chat, passed on as the desktop's New chat gets it. */
export interface RemoteChatStart {
  readonly provider: unknown;
  readonly approvalMode?: unknown;
  readonly reach?: unknown;
  readonly model?: unknown;
  readonly effort?: unknown;
  /** The new chat neither reads nor saves memories, as the desktop's "Don't use memory" pill. */
  readonly memoryOff?: boolean;
  /** The phone's own id for this new chat: a start sent again with it, under any request id, gets the chat the first one started. */
  readonly startId?: string;
}

/** A change to a chat's marks, as the desktop's chat list makes it: its name, pinned or archived. */
export interface RemoteChatMark {
  readonly name?: string | null;
  readonly pinned?: boolean;
  readonly archived?: boolean;
  /** Archiving closes the chat's sessions unless false, which keeps them as the user's own. */
  readonly closeSessions?: boolean;
}

/** A change to an open chat's model, effort, approval mode or vault reach, passed on as the desktop's message box makes it. */
export type ChatSettingChange =
  | { readonly kind: 'model'; readonly model: unknown }
  | { readonly kind: 'effort'; readonly effort: unknown }
  | { readonly kind: 'approval_mode'; readonly mode: unknown }
  | { readonly kind: 'reach'; readonly reach: unknown };

export type RemoteRequest =
  | { readonly id: string; readonly t: 'host.info'; readonly recheck: boolean }
  | { readonly id: string; readonly t: 'chats.list' }
  | { readonly id: string; readonly t: 'chat.read'; readonly chatId: string; readonly before: number | null; readonly limit: number }
  | { readonly id: string; readonly t: 'chat.watch'; readonly chatId: string; readonly from: number; readonly queue?: true }
  | { readonly id: string; readonly t: 'chat.unwatch'; readonly chatId: string }
  | { readonly id: string; readonly t: 'chat.send'; readonly chatId: string; readonly text: string; readonly queue?: true }
  | { readonly id: string; readonly t: 'chat.stop'; readonly chatId: string }
  | { readonly id: string; readonly t: 'chat.start'; readonly start: RemoteChatStart; readonly text: string }
  | { readonly id: string; readonly t: 'question.get'; readonly requestId: string }
  | { readonly id: string; readonly t: 'question.answer'; readonly reply: RemoteAnswer }
  | RewindAndPictureRequest
  | ScheduledRequest
  | HostStateRequest
  | ChatSettingsRequest
  | ChatActionRequest
  | QueueRequest
  | MemoryRequest;

/** What the desktop's chat list and chat pane do to a chat: continue it, name, pin or archive it, switch back, search. */
export type ChatActionRequest =
  | { readonly id: string; readonly t: 'chat.continue'; readonly chatId: string }
  | { readonly id: string; readonly t: 'chat.mark'; readonly chatId: string; readonly mark: RemoteChatMark }
  | { readonly id: string; readonly t: 'chat.switch_back'; readonly chatId: string; readonly part: string }
  | { readonly id: string; readonly t: 'chats.search'; readonly query: string };

/** What the user does to one waiting message, from the list a phone shows. */
export type QueueRequest = { readonly id: string; readonly t: 'chat.queue_remove' | 'chat.queue_send_now'; readonly chatId: string; readonly messageId: string };

/** The answers to a chat's memory notes and its offer card, as the desktop's chat gives them. */
export type MemoryRequest =
  | { readonly id: string; readonly t: 'memory.undo' | 'memory.keep'; readonly chatId: string; readonly noteId: string }
  | { readonly id: string; readonly t: 'memory.offer_decline'; readonly chatId: string; readonly offerId: string };

/** An open chat's model, effort, approval mode and vault reach: read, and changed one at a time. */
export type ChatSettingsRequest =
  | { readonly id: string; readonly t: 'chat.settings'; readonly chatId: string }
  | { readonly id: string; readonly t: 'chat.set_model' | 'chat.set_effort' | 'chat.set_approval_mode' | 'chat.set_reach'; readonly chatId: string; readonly change: ChatSettingChange };

/** Rewinding a chat, and the pictures of a chat: its saved screenshots and its sessions while shown. */
export type RewindAndPictureRequest =
  | { readonly id: string; readonly t: 'chat.rewind_plan'; readonly chatId: string; readonly messageId: string }
  | { readonly id: string; readonly t: 'chat.rewind'; readonly chatId: string; readonly messageId: string; readonly closeSessions: boolean }
  | { readonly id: string; readonly t: 'chat.picture'; readonly chatId: string; readonly index: number; readonly image: number }
  | { readonly id: string; readonly t: 'chat.sessions'; readonly chatId: string }
  | { readonly id: string; readonly t: 'session.watch'; readonly chatId: string; readonly sessionId: string; readonly maxWidth: number }
  | { readonly id: string; readonly t: 'session.unwatch'; readonly sessionId: string };

/** Scheduled chats: seen, paused or resumed, and run now. Creating or changing one is done at the host. */
export type ScheduledRequest =
  | { readonly id: string; readonly t: 'scheduled.list' }
  | { readonly id: string; readonly t: 'scheduled.set_paused'; readonly scheduleId: string; readonly paused: boolean }
  | { readonly id: string; readonly t: 'scheduled.run_now'; readonly scheduleId: string };

/** Host states, and the summary a phone with several hosts asks each one for. */
export type HostStateRequest = { readonly id: string; readonly t: 'host.summary' };

export type RemoteRequestType = RemoteRequest['t'];

export type ParsedRequest = { readonly ok: true; readonly request: RemoteRequest } | { readonly ok: false; readonly id: string | null; readonly error: RemoteError };

class BadRequest extends Error {}

type Args = Record<string, unknown>;

function chatIdOf(args: Args): string {
  const chatId = args.chatId;
  if (typeof chatId !== 'string' || chatId === '' || chatId.length > CHAT_ID_MAX) throw new BadRequest('No chat was named.');
  return chatId;
}

function countOf(args: Args, name: string, what: string): number {
  const value = args[name];
  if (!Number.isInteger(value) || (value as number) < 0) throw new BadRequest(what);
  return value as number;
}

function textOf(args: Args): string {
  const text = args.text;
  if (typeof text !== 'string' || text.trim() === '') throw new BadRequest('The message is empty.');
  return text;
}

/** The phone shows the waiting messages; one that does not say gets what phones got before there were any. */
function queueOf(args: Args): { queue?: true } {
  if (args.queue !== undefined && typeof args.queue !== 'boolean') throw new BadRequest('Say whether the phone shows what waits.');
  return args.queue === true ? { queue: true } : {};
}

function limitOf(args: Args): number {
  if (args.limit === undefined) return READ_LIMIT_DEFAULT;
  const limit = countOf(args, 'limit', 'Say how many events to read.');
  if (limit < 1 || limit > READ_LIMIT_MAX) throw new BadRequest(`Read 1 to ${READ_LIMIT_MAX} events at a time.`);
  return limit;
}

function requestIdOf(args: Args): string {
  const requestId = args.requestId;
  if (typeof requestId !== 'string' || requestId === '' || requestId.length > REQUEST_ID_MAX) throw new BadRequest('No question was named.');
  return requestId;
}

function bindingOf(args: Args, name: 'call' | 'offer'): string {
  const value = args[name];
  if (typeof value !== 'string' || value === '' || value.length > BINDING_MAX) throw new BadRequest('The answer does not say which question it is for.');
  return value;
}

function sigOf(args: Args): string | null {
  const sig = args.sig;
  if (sig === undefined) return null;
  if (typeof sig !== 'string' || sig.length > BINDING_MAX) throw new BadRequest('The answer’s signature cannot be read.');
  return sig;
}

function replyOf(args: Args): RemoteAnswer {
  const requestId = requestIdOf(args);
  const call = bindingOf(args, 'call');
  const offer = bindingOf(args, 'offer');
  const answer = parseAnswer({ choice: args.choice, note: args.note });
  if (!answer) throw new BadRequest('That is not an answer to the question.');
  return { requestId, call, offer, answer, sig: sigOf(args) };
}

/** Older phones offered to go on in a new chat on the other provider; a chat now keeps its provider, so that start is refused rather than run without what it asked for. */
const NO_CONTINUE_FROM = 'A chat keeps its provider. Start a new chat instead.';

function memoryOffOf(args: Args): boolean | undefined {
  if (args.memoryOff === undefined) return undefined;
  if (typeof args.memoryOff !== 'boolean') throw new BadRequest('Say whether to start the chat with memory off.');
  return args.memoryOff;
}

function startIdOf(args: Args): string | undefined {
  if (args.startId === undefined) return undefined;
  if (typeof args.startId !== 'string' || !ID_RE.test(args.startId)) throw new BadRequest('That is not an id for a new chat.');
  return args.startId;
}

function startOf(args: Args): RemoteChatStart {
  if (args.continueFrom !== undefined) throw new BadRequest(NO_CONTINUE_FROM);
  const memoryOff = memoryOffOf(args);
  const startId = startIdOf(args);
  return {
    provider: args.provider,
    ...(args.approvalMode === undefined ? {} : { approvalMode: args.approvalMode }),
    ...(args.reach === undefined ? {} : { reach: args.reach }),
    ...(args.model === undefined ? {} : { model: args.model }),
    ...(args.effort === undefined ? {} : { effort: args.effort }),
    ...(memoryOff === undefined ? {} : { memoryOff }),
    ...(startId === undefined ? {} : { startId }),
  };
}

function named(args: Args, name: string, missing: string): unknown {
  if (args[name] === undefined) throw new BadRequest(missing);
  return args[name];
}

const SETTINGS_READERS: Record<ChatSettingsRequest['t'], (id: string, args: Args) => RemoteRequest> = {
  'chat.settings': (id, a) => ({ id, t: 'chat.settings', chatId: chatIdOf(a) }),
  'chat.set_model': (id, a) => ({ id, t: 'chat.set_model', chatId: chatIdOf(a), change: { kind: 'model', model: named(a, 'model', 'No model was named.') } }),
  'chat.set_effort': (id, a) => ({ id, t: 'chat.set_effort', chatId: chatIdOf(a), change: { kind: 'effort', effort: named(a, 'effort', 'Name an effort, or null for the default.') } }),
  'chat.set_approval_mode': (id, a) => ({ id, t: 'chat.set_approval_mode', chatId: chatIdOf(a), change: { kind: 'approval_mode', mode: named(a, 'mode', 'That is not an approval mode.') } }),
  'chat.set_reach': (id, a) => ({ id, t: 'chat.set_reach', chatId: chatIdOf(a), change: { kind: 'reach', reach: named(a, 'reach', 'Say which vaults the chat can reach.') } }),
};

// Rewind and pictures.
const ITEM_ID_MAX = 100;
export const PICTURE_WIDTH_MIN = 320;
export const PICTURE_WIDTH_MAX = 2048;
export const PICTURE_WIDTH_DEFAULT = 1024;

function itemIdOf(args: Args, name: string, missing: string): string {
  const value = args[name];
  if (typeof value !== 'string' || value === '' || value.length > ITEM_ID_MAX) throw new BadRequest(missing);
  return value;
}

const messageIdOf = (args: Args) => itemIdOf(args, 'messageId', 'No message was named.');
const sessionIdOf = (args: Args) => itemIdOf(args, 'sessionId', 'No session was named.');

function closeSessionsOf(args: Args): boolean {
  if (args.closeSessions === undefined) return false;
  if (typeof args.closeSessions !== 'boolean') throw new BadRequest('Say whether to close the sessions.');
  return args.closeSessions;
}

function pictureAt(args: Args, name: string, fallback: number | null): number {
  const value = args[name] ?? fallback;
  if (!Number.isInteger(value) || (value as number) < 0) throw new BadRequest('Say which picture.');
  return value as number;
}

function widthOf(args: Args): number {
  const width = args.maxWidth ?? PICTURE_WIDTH_DEFAULT;
  if (!Number.isInteger(width) || (width as number) < PICTURE_WIDTH_MIN || (width as number) > PICTURE_WIDTH_MAX) {
    throw new BadRequest(`Ask for a picture ${PICTURE_WIDTH_MIN} to ${PICTURE_WIDTH_MAX} pixels wide.`);
  }
  return width as number;
}

const REWIND_AND_PICTURE_READERS: Record<RewindAndPictureRequest['t'], (id: string, args: Args) => RemoteRequest> = {
  'chat.rewind_plan': (id, a) => ({ id, t: 'chat.rewind_plan', chatId: chatIdOf(a), messageId: messageIdOf(a) }),
  'chat.rewind': (id, a) => ({ id, t: 'chat.rewind', chatId: chatIdOf(a), messageId: messageIdOf(a), closeSessions: closeSessionsOf(a) }),
  'chat.picture': (id, a) => ({ id, t: 'chat.picture', chatId: chatIdOf(a), index: pictureAt(a, 'index', null), image: pictureAt(a, 'image', 0) }),
  'chat.sessions': (id, a) => ({ id, t: 'chat.sessions', chatId: chatIdOf(a) }),
  'session.watch': (id, a) => ({ id, t: 'session.watch', chatId: chatIdOf(a), sessionId: sessionIdOf(a), maxWidth: widthOf(a) }),
  'session.unwatch': (id, a) => ({ id, t: 'session.unwatch', sessionId: sessionIdOf(a) }),
};

// Chat actions and memory answers.
/** Longer than any chat name the desktop keeps (chat-marks.ts NAME_MAX); the desktop's own check then applies. */
const MARK_NAME_MAX = 1000;
export const SEARCH_QUERY_MAX = 200;

function optionalFlag(args: Args, name: 'pinned' | 'archived' | 'closeSessions', what: string): boolean | undefined {
  const value = args[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new BadRequest(what);
  return value;
}

function markOf(args: Args): RemoteChatMark {
  const name = args.name;
  if (name !== undefined && name !== null && (typeof name !== 'string' || name.length > MARK_NAME_MAX)) throw new BadRequest('The chat name is not text.');
  const pinned = optionalFlag(args, 'pinned', 'Say whether to pin the chat.');
  const archived = optionalFlag(args, 'archived', 'Say whether to archive the chat.');
  const closeSessions = optionalFlag(args, 'closeSessions', 'Say whether to close the chat’s sessions.');
  if (name === undefined && pinned === undefined && archived === undefined) throw new BadRequest('Say what to change: the name, pinned or archived.');
  return {
    ...(name === undefined ? {} : { name: name as string | null }),
    ...(pinned === undefined ? {} : { pinned }),
    ...(archived === undefined ? {} : { archived }),
    ...(closeSessions === undefined ? {} : { closeSessions }),
  };
}

function queryOf(args: Args): string {
  const query = args.query;
  if (typeof query !== 'string' || query.length > SEARCH_QUERY_MAX) throw new BadRequest(`Search for up to ${SEARCH_QUERY_MAX} characters.`);
  return query;
}

const CHAT_ACTION_READERS: Record<ChatActionRequest['t'], (id: string, args: Args) => RemoteRequest> = {
  'chat.continue': (id, a) => ({ id, t: 'chat.continue', chatId: chatIdOf(a) }),
  'chat.mark': (id, a) => ({ id, t: 'chat.mark', chatId: chatIdOf(a), mark: markOf(a) }),
  'chat.switch_back': (id, a) => ({ id, t: 'chat.switch_back', chatId: chatIdOf(a), part: itemIdOf(a, 'part', 'No hidden part was named.') }),
  'chats.search': (id, a) => ({ id, t: 'chats.search', query: queryOf(a) }),
};

const waitingIdOf = (args: Args) => itemIdOf(args, 'id', 'No message was named.');

const QUEUE_READERS: Record<QueueRequest['t'], (id: string, args: Args) => RemoteRequest> = {
  'chat.queue_remove': (id, a) => ({ id, t: 'chat.queue_remove', chatId: chatIdOf(a), messageId: waitingIdOf(a) }),
  'chat.queue_send_now': (id, a) => ({ id, t: 'chat.queue_send_now', chatId: chatIdOf(a), messageId: waitingIdOf(a) }),
};

const noteIdOf = (args: Args) => itemIdOf(args, 'noteId', 'No memory note was named.');

const MEMORY_READERS: Record<MemoryRequest['t'], (id: string, args: Args) => RemoteRequest> = {
  'memory.undo': (id, a) => ({ id, t: 'memory.undo', chatId: chatIdOf(a), noteId: noteIdOf(a) }),
  'memory.keep': (id, a) => ({ id, t: 'memory.keep', chatId: chatIdOf(a), noteId: noteIdOf(a) }),
  'memory.offer_decline': (id, a) => ({ id, t: 'memory.offer_decline', chatId: chatIdOf(a), offerId: itemIdOf(a, 'offerId', 'No offer was named.') }),
};

function recheckOf(args: Args): boolean {
  if (args.recheck === undefined) return false;
  if (typeof args.recheck !== 'boolean') throw new BadRequest('Say whether to check the providers again.');
  return args.recheck;
}

// Scheduled chats.
const scheduleIdOf = (args: Args) => itemIdOf(args, 'id', 'No scheduled chat was named.');

function pausedOf(args: Args): boolean {
  if (typeof args.paused !== 'boolean') throw new BadRequest('Say whether to pause the scheduled chat.');
  return args.paused;
}

const SCHEDULED_READERS: Record<ScheduledRequest['t'], (id: string, args: Args) => RemoteRequest> = {
  'scheduled.list': (id) => ({ id, t: 'scheduled.list' }),
  'scheduled.set_paused': (id, a) => ({ id, t: 'scheduled.set_paused', scheduleId: scheduleIdOf(a), paused: pausedOf(a) }),
  'scheduled.run_now': (id, a) => ({ id, t: 'scheduled.run_now', scheduleId: scheduleIdOf(a) }),
};

/** Requests refused by name with what to do instead: they are done at the host, never from a phone. */
const AT_THE_HOST: Readonly<Record<string, string>> = {
  'scheduled.create': 'Set up, change or delete scheduled chats on the computer itself.',
  'scheduled.update': 'Set up, change or delete scheduled chats on the computer itself.',
  'scheduled.delete': 'Set up, change or delete scheduled chats on the computer itself.',
};

const READERS: Record<RemoteRequestType, (id: string, args: Args) => RemoteRequest> = {
  ...REWIND_AND_PICTURE_READERS,
  ...SETTINGS_READERS,
  ...SCHEDULED_READERS,
  ...CHAT_ACTION_READERS,
  ...QUEUE_READERS,
  ...MEMORY_READERS,
  'host.info': (id, a) => ({ id, t: 'host.info', recheck: recheckOf(a) }),
  'chats.list': (id) => ({ id, t: 'chats.list' }),
  'chat.read': (id, a) => ({
    id,
    t: 'chat.read',
    chatId: chatIdOf(a),
    before: a.before === undefined ? null : countOf(a, 'before', 'Say where to read up to.'),
    limit: limitOf(a),
  }),
  'chat.watch': (id, a) => ({ id, t: 'chat.watch', chatId: chatIdOf(a), from: countOf(a, 'from', 'Say where to watch from.'), ...queueOf(a) }),
  'chat.unwatch': (id, a) => ({ id, t: 'chat.unwatch', chatId: chatIdOf(a) }),
  'chat.send': (id, a) => ({ id, t: 'chat.send', chatId: chatIdOf(a), text: textOf(a), ...queueOf(a) }),
  'chat.stop': (id, a) => ({ id, t: 'chat.stop', chatId: chatIdOf(a) }),
  'chat.start': (id, a) => ({ id, t: 'chat.start', start: startOf(a), text: textOf(a) }),
  'question.get': (id, a) => ({ id, t: 'question.get', requestId: requestIdOf(a) }),
  'question.answer': (id, a) => ({ id, t: 'question.answer', reply: replyOf(a) }),
  // Host states and several hosts on one phone.
  'host.summary': (id) => ({ id, t: 'host.summary' }),
};

/**
 * What each request is when it comes again under its id (docs/REMOTE_LINK.md, Sent again after a drop):
 * one that acts is acted on once per id, a read is read again, and a watch or its end belongs to its
 * session. The phone keeps the same table (vectors: `__vectors__/remote-requests.json`).
 */
export type RequestKind = 'acts' | 'read' | 'watch';

export const REQUEST_KINDS: Readonly<Record<RemoteRequestType, RequestKind>> = {
  'host.info': 'read',
  'host.summary': 'read',
  'chats.list': 'read',
  'chats.search': 'read',
  'chat.read': 'read',
  'chat.settings': 'read',
  'chat.sessions': 'read',
  'chat.picture': 'read',
  'chat.rewind_plan': 'read',
  'question.get': 'read',
  'scheduled.list': 'read',
  'chat.watch': 'watch',
  'chat.unwatch': 'watch',
  'session.watch': 'watch',
  'session.unwatch': 'watch',
  'chat.send': 'acts',
  'chat.stop': 'acts',
  'chat.start': 'acts',
  'chat.continue': 'acts',
  'chat.mark': 'acts',
  'chat.switch_back': 'acts',
  'chat.queue_remove': 'acts',
  'chat.queue_send_now': 'acts',
  'chat.rewind': 'acts',
  'chat.set_model': 'acts',
  'chat.set_effort': 'acts',
  'chat.set_approval_mode': 'acts',
  'chat.set_reach': 'acts',
  'question.answer': 'acts',
  'scheduled.set_paused': 'acts',
  'scheduled.run_now': 'acts',
  'memory.undo': 'acts',
  'memory.keep': 'acts',
  'memory.offer_decline': 'acts',
};

const refuse = (id: string | null, code: RemoteErrorCode, message: string): ParsedRequest => ({ ok: false, id, error: { code, message } });

export function parseRemoteRequest(message: Record<string, unknown>): ParsedRequest {
  const id = typeof message.id === 'string' && ID_RE.test(message.id) ? message.id : null;
  if (id === null) return refuse(null, 'bad_request', 'The request has no id.');
  if (message.v !== REMOTE_PROTOCOL) {
    return refuse(id, 'unsupported_version', `This computer speaks version ${REMOTE_PROTOCOL} of the chat link. Update Conduit on both devices.`);
  }
  const t = message.t;
  if (typeof t === 'string' && Object.hasOwn(AT_THE_HOST, t)) return refuse(id, 'refused', AT_THE_HOST[t]);
  if (typeof t !== 'string' || !Object.hasOwn(READERS, t)) return refuse(id, 'unknown_request', 'This computer does not take that request.');
  const raw = message.args ?? {};
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return refuse(id, 'bad_request', 'The request is not well formed.');
  try {
    return { ok: true, request: READERS[t as RemoteRequestType](id, raw as Args) };
  } catch (err) {
    if (err instanceof BadRequest) return refuse(id, 'bad_request', err.message);
    throw err;
  }
}
