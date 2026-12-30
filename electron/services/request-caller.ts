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

/** Throws when the caller no longer wants the request; `done` is how much of a text went out already. */
export type Wanted = (done?: number) => void;

const wantedStorage = new AsyncLocalStorage<Wanted>();

/**
 * Runs an act its caller may stop wanting meanwhile. `left` gives the answer to a caller that did,
 * else null; it is asked wherever the act calls `mustStillBeWanted`, and its answer then stands.
 */
export async function runWhileWanted<R>(left: (done: number) => R | null, run: () => Promise<R>): Promise<R> {
  const cut: { answer: R | null } = { answer: null };
  const wanted: Wanted = (done = 0) => {
    cut.answer ??= left(done);
    if (cut.answer !== null) throw new Error('The caller no longer wants this.');
  };
  try {
    const answer = await wantedStorage.run(wanted, run);
    return cut.answer ?? answer;
  } catch (err) {
    if (cut.answer !== null) return cut.answer;
    throw err;
  }
}

/** The check of the request being served, for an act that goes out from a callback, where nothing says whose it is. */
export function wantedNow(): Wanted {
  return wantedStorage.getStore() ?? (() => {});
}

/** Called after every wait of an act, right before more of it goes out. The user's own acts always pass. */
export function mustStillBeWanted(done?: number): void {
  wantedNow()(done);
}

/** `sessionId`: the open session the request acts in; null when it acts in none. */
export function runInSession<T>(sessionId: string | null, fn: () => T): T {
  return sessionStorage.run(sessionId, fn);
}

/** The open session the request being served acts in, or null. */
export function currentSession(): string | null {
  return sessionStorage.getStore() ?? null;
}
