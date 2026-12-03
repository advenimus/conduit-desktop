/**
 * What a paired phone may ask of this computer over its chat link, read from one message. The list is
 * closed: anything else is refused by name, so a phone can never take over a session, answer a
 * question or change a schedule here through this link. What a request asks for is then checked by
 * the same code the desktop's own screens go through (ipc/remote-chats.ts).
 */

export const REMOTE_PROTOCOL = 1;
export const READ_LIMIT_DEFAULT = 50;
export const READ_LIMIT_MAX = 200;
const ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const CHAT_ID_MAX = 100;

export type RemoteErrorCode = 'bad_request' | 'unknown_request' | 'unsupported_version' | 'not_found' | 'refused' | 'failed';

export interface RemoteError {
  readonly code: RemoteErrorCode;
  readonly message: string;
}

/** What a phone chose for a new chat, passed on as the desktop's New chat gets it. */
export interface RemoteChatStart {
  readonly provider: unknown;
  readonly approvalMode?: unknown;
  readonly reach?: unknown;
}

export type RemoteRequest =
  | { readonly id: string; readonly t: 'host.info' }
  | { readonly id: string; readonly t: 'chats.list' }
  | { readonly id: string; readonly t: 'chat.read'; readonly chatId: string; readonly before: number | null; readonly limit: number }
  | { readonly id: string; readonly t: 'chat.watch'; readonly chatId: string; readonly from: number }
  | { readonly id: string; readonly t: 'chat.unwatch'; readonly chatId: string }
  | { readonly id: string; readonly t: 'chat.send'; readonly chatId: string; readonly text: string }
  | { readonly id: string; readonly t: 'chat.start'; readonly start: RemoteChatStart; readonly text: string };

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

function startOf(args: Args): RemoteChatStart {
  return {
    provider: args.provider,
    ...(args.approvalMode === undefined ? {} : { approvalMode: args.approvalMode }),
    ...(args.reach === undefined ? {} : { reach: args.reach }),
  };
}

const READERS: Record<RemoteRequestType, (id: string, args: Args) => RemoteRequest> = {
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
  'chat.start': (id, a) => ({ id, t: 'chat.start', start: startOf(a), text: textOf(a) }),
};

const refuse = (id: string | null, code: RemoteErrorCode, message: string): ParsedRequest => ({ ok: false, id, error: { code, message } });

export function parseRemoteRequest(message: Record<string, unknown>): ParsedRequest {
  const id = typeof message.id === 'string' && ID_RE.test(message.id) ? message.id : null;
  if (id === null) return refuse(null, 'bad_request', 'The request has no id.');
  if (message.v !== REMOTE_PROTOCOL) {
    return refuse(id, 'unsupported_version', `This computer speaks version ${REMOTE_PROTOCOL} of the chat link. Update Conduit on both devices.`);
  }
  const t = message.t;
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
