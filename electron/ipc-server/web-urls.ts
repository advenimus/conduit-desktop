/** Agents open only web pages: an http or https address. Other schemes reach local files or other apps. */

import { errorResponse, type IpcResponse } from './ipc-response.js';

const WEB_SCHEMES = new Set(['http:', 'https:']);

/** The refusal for an address an agent may not open; null for an http or https URL. */
export function webUrlRefusal(url: unknown): IpcResponse | null {
  let parsed: URL | null = null;
  try {
    parsed = typeof url === 'string' ? new URL(url) : null;
  } catch {
    parsed = null;
  }
  if (parsed && WEB_SCHEMES.has(parsed.protocol)) return null;
  return errorResponse('INVALID_ARGUMENT', 'Give a full http:// or https:// address. Agents can open only web pages.');
}
