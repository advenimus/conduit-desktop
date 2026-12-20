// Web sessions show web pages only: no local files, app pages or links into other apps.

const PAGE_PROTOCOLS = new Set(['http:', 'https:']);

/** Frames also build pages from blank, inline and in-memory documents. */
const FRAME_PROTOCOLS = new Set(['http:', 'https:', 'about:', 'blob:', 'data:']);

function protocolOf(url: string): string | null {
  try {
    return new URL(url).protocol;
  } catch {
    return null;
  }
}

/** An address a session or tab may be opened at or sent to. A new tab may also start blank. */
export function isWebPageAddress(url: string, { blank = false }: { blank?: boolean } = {}): boolean {
  if (blank && url === 'about:blank') return true;
  const protocol = protocolOf(url);
  return protocol !== null && PAGE_PROTOCOLS.has(protocol);
}

/** Where a page or any frame in it may navigate itself. */
export function mayFrameNavigate(url: string): boolean {
  const protocol = protocolOf(url);
  return protocol !== null && FRAME_PROTOCOLS.has(protocol);
}

export function assertWebPageAddress(url: string): void {
  if (!isWebPageAddress(url)) throw new Error(`Web sessions open only http and https addresses: ${url.slice(0, 200)}`);
}
