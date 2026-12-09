// Whether a failed team sync call failed because the server could not be reached (the change waits,
// and is sent once the link returns) rather than because the server refused it (the change backs
// off on its own). ConduitDb reports an unreachable server as an error object with code NETWORK or
// ABORT instead of throwing.

const LINK_CODES = new Set(['NETWORK', 'ABORT']);
const LINK_WORDS = ['network', 'fetch', 'timeout', 'econnrefused', 'enotfound', 'econnreset'];

export function isLinkFailure(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  if (LINK_CODES.has(String((err as { code?: unknown }).code))) return true;
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return LINK_WORDS.some((w) => msg.includes(w));
}
