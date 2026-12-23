/**
 * Who the MCP request being served came from, carried through every await of that request, so
 * work it starts (like a question in the approval queue) can be traced back to an external agent,
 * or to the Conduit chat whose agent sent it.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * 'conduit': a chat Conduit started itself. 'terminal': a terminal chat Conduit started; the
 * "Allow external agents" switch does not apply to it, but its calls are approved like an external
 * agent's. 'outside': an external agent.
 */
export type Caller = 'conduit' | 'terminal' | 'outside';

/** One of Conduit's own chats, as a question names it. */
export interface ChatRef {
  readonly id: string;
  readonly name: string;
}

const storage = new AsyncLocalStorage<Caller>();
const chatStorage = new AsyncLocalStorage<ChatRef>();
const sessionStorage = new AsyncLocalStorage<string | null>();

export function runAsCaller<T>(caller: Caller, fn: () => T): T {
  return storage.run(caller, fn);
}

/** The caller of the request being served, or null outside any MCP request. */
export function currentCaller(): Caller | null {
  return storage.getStore() ?? null;
}

export function runInChat<T>(chat: ChatRef, fn: () => T): T {
  return chatStorage.run(chat, fn);
}

/** The chat whose agent sent the request being served, or null. */
export function currentChat(): ChatRef | null {
  return chatStorage.getStore() ?? null;
}

/** `sessionId`: the open session the request acts in; null when it acts in none. */
export function runInSession<T>(sessionId: string | null, fn: () => T): T {
  return sessionStorage.run(sessionId, fn);
}

/** The open session the request being served acts in, or null. */
export function currentSession(): string | null {
  return sessionStorage.getStore() ?? null;
}
