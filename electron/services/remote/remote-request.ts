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
  /** A chat of the account the new chat carries a summary of, as the desktop's Continue in does. */
  readonly continueFrom?: string;
}

/** A change to an open chat's model, effort, approval mode or vault reach, passed on as the desktop's message box makes it. */
export type ChatSettingChange =
  | { readonly kind: 'model'; readonly model: unknown }
  | { readonly kind: 'effort'; readonly effort: unknown }
  | { readonly kind: 'approval_mode'; readonly mode: unknown }
  | { readonly kind: 'reach'; readonly reach: unknown };

export type RemoteRequest =
  | { readonly id: string; readonly t: 'host.info' }
  | { readonly id: string; readonly t: 'chats.list' }
  | { readonly id: string; readonly t: 'chat.read'; readonly chatId: string; readonly before: number | null; readonly limit: number }
  | { readonly id: string; readonly t: 'chat.watch'; readonly chatId: string; readonly from: number }
  | { readonly id: string; readonly t: 'chat.unwatch'; readonly chatId: string }
  | { readonly id: string; readonly t: 'chat.send'; readonly chatId: string; readonly text: string }
  | { readonly id: string; readonly t: 'chat.stop'; readonly chatId: string }
  | { readonly id: string; readonly t: 'chat.start'; readonly start: RemoteChatStart; readonly text: string }
  | { readonly id: string; readonly t: 'question.get'; readonly requestId: string }
  | { readonly id: string; readonly t: 'question.answer'; readonly reply: RemoteAnswer }
  | RewindAndPictureRequest
  | ScheduledRequest
  | HostStateRequest
  | ChatSettingsRequest;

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

function continueFromOf(args: Args): string | undefined {
  if (args.continueFrom === undefined) return undefined;
  return chatIdOf({ chatId: args.continueFrom });
}

function startOf(args: Args): RemoteChatStart {
  const continueFrom = continueFromOf(args);
  return {
    provider: args.provider,
    ...(args.approvalMode === undefined ? {} : { approvalMode: args.approvalMode }),
    ...(args.reach === undefined ? {} : { reach: args.reach }),
    ...(args.model === undefined ? {} : { model: args.model }),
    ...(args.effort === undefined ? {} : { effort: args.effort }),
    ...(continueFrom === undefined ? {} : { continueFrom }),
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
  'host.info': (id) => ({ id, t: 'host.info' }),
  'chats.list': (id) => ({ id, t: 'chats.list' }),
  'chat.read': (id, a) => ({
    id,
    t: 'chat.read',
    chatId: chatIdOf(a),
    before: a.before === undefined ? null : countOf(a, 'before', 'Say where to read up to.'),
    limit: limitOf(a),
  }),
  'chat.watch': (id, a) => ({ id, t: 'chat.watch', chatId: chatIdOf(a), from: countOf(a, 'from', 'Say where to watch from.') }),
  'chat.unwatch': (id, a) => ({ id, t: 'chat.unwatch', chatId: chatIdOf(a) }),
  'chat.send': (id, a) => ({ id, t: 'chat.send', chatId: chatIdOf(a), text: textOf(a) }),
  'chat.stop': (id, a) => ({ id, t: 'chat.stop', chatId: chatIdOf(a) }),
  'chat.start': (id, a) => ({ id, t: 'chat.start', start: startOf(a), text: textOf(a) }),
  'question.get': (id, a) => ({ id, t: 'question.get', requestId: requestIdOf(a) }),
  'question.answer': (id, a) => ({ id, t: 'question.answer', reply: replyOf(a) }),
  // Host states and several hosts on one phone.
  'host.summary': (id) => ({ id, t: 'host.summary' }),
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
