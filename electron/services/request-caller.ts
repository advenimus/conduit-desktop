/**
 * Who the MCP request being served came from, carried through every await of that request, so
 * work it starts (like a question in the approval queue) can be traced back to an external agent.
 */

import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * 'conduit': a chat Conduit started itself. 'terminal': a terminal chat Conduit started; the
 * "Allow external agents" switch does not apply to it, but its calls are approved like an external
 * agent's. 'outside': an external agent.
 */
export type Caller = 'conduit' | 'terminal' | 'outside';

const storage = new AsyncLocalStorage<Caller>();

export function runAsCaller<T>(caller: Caller, fn: () => T): T {
  return storage.run(caller, fn);
}

/** The caller of the request being served, or null outside any MCP request. */
export function currentCaller(): Caller | null {
  return storage.getStore() ?? null;
}
