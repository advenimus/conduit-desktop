/**
 * How long a line on the agent socket may grow before it is refused. The request line carries the
 * link proof inside it, so it is read whole before the proof can be checked; these caps bound what
 * any local program can make the app hold.
 */

import { errorResponse } from './ipc-response.js';

/** The helper's hello: a type and a 64-character challenge. */
export const HELLO_LINE_MAX = 1024;
/** A request: generous for a long document or article an agent writes. */
export const REQUEST_LINE_MAX = 16 * 1024 * 1024;

export const TOO_LARGE = errorResponse('REQUEST_TOO_LARGE', 'The request is larger than Conduit takes on its agent socket.');

/** The cap for the line at `index` (0 is the hello). */
export function lineMax(index: number): number {
  return index === 0 ? HELLO_LINE_MAX : REQUEST_LINE_MAX;
}
