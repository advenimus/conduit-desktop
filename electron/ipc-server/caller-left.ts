/**
 * Whether the caller still wants what it asked for: a request can wait long after its approval, for the
 * user, for its turn or for a shell. When the chat ended, the user stopped its reply, or the connection
 * closed meanwhile, nothing more of the request goes out. A request that only reads is answered all the same.
 */

import type { ReplyStops } from '../services/chats/reply-stops.js';
import type { ToolCallPasses } from '../services/chats/tool-call-passes.js';
import { CHAT_ENDED, CHAT_ENDED_CODE } from './chat-call-gate.js';
import { errorResponse, type IpcResponse } from './ipc-response.js';

/** Every other request changes something, one this list does not know yet included. */
const ONLY_READS: ReadonlySet<string> = new Set([
  'TerminalReadScreen', 'TerminalReadBuffer',
  'RdpScreenshot', 'RdpGetDimensions', 'VncScreenshot', 'VncGetDimensions',
  'WebSessionScreenshot', 'WebSessionReadContent', 'WebSessionGetUrl', 'WebSessionGetTitle', 'WebSessionGetDimensions', 'WebSessionGetElements', 'WebSessionGetTabs',
  'ConnectionList', 'CredentialList', 'CredentialGet', 'EntryGetInfo', 'EntryGetDocument', 'EntryList', 'EntrySearch',
  'KbContext', 'KbSearch', 'KbRead', 'MemoryList', 'ScheduledChatList', 'GetTierInfo',
]);

const REPLY_STOPPED = 'The user stopped this reply, so its tools no longer act.';
const CALLER_GONE = "The request's connection closed before it was done.";
const NOTHING = ' Nothing was done.';

/** The answer to a caller that left, else null. `typed`: how many characters of its text went out before. */
export type CallerLeft = (typed?: number) => IpcResponse | null;

export interface CallerLeftDeps {
  readonly passes: Pick<ToolCallPasses, 'chatOf' | 'ended'>;
  readonly stops: Pick<ReplyStops, 'watch'>;
}

/** Made as the request comes in, so a Stop pressed at any time after counts. */
export function callerLeft(request: { readonly type: string; readonly token?: unknown }, connection: AbortSignal | undefined, { passes, stops }: CallerLeftDeps): CallerLeft {
  if (ONLY_READS.has(request.type)) return () => null;
  const chat = passes.chatOf(request.token);
  const wasStopped = chat === null ? () => false : stops.watch(chat.id);
  return (typed = 0) => {
    const why = passes.ended(request.token) ? [CHAT_ENDED_CODE, CHAT_ENDED]
      : wasStopped() ? [CHAT_ENDED_CODE, REPLY_STOPPED]
        : connection?.aborted ? ['CALLER_GONE', CALLER_GONE]
          : null;
    if (why === null) return null;
    const [code, message] = why;
    if (typed === 0) return errorResponse(code, `${message}${NOTHING}`);
    const { type, payload } = errorResponse(code, `${message} Only the first ${typed} characters were typed, and no Enter after them.`);
    return { type, payload: { ...(payload as object), typed } };
  };
}
