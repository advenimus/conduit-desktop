/**
 * A web page's favicon as a data: URL for the tab bar. The app's own pages load no remote images
 * (their Content-Security-Policy), so the icon is fetched here, in the page's own session.
 */

export const MAX_FAVICON_BYTES = 64 * 1024;
const FETCH_TIMEOUT_MS = 10_000;

export type FaviconFetch = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

const SIGNATURES: ReadonlyArray<{ type: string; bytes: number[] }> = [
  { type: 'image/x-icon', bytes: [0x00, 0x00, 0x01, 0x00] },
  { type: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { type: 'image/gif', bytes: [0x47, 0x49, 0x46, 0x38] },
  { type: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
];

/** The declared image type, or one read off the bytes for servers that send icons as octet-stream. */
function imageType(declared: string | null, body: Uint8Array): string | null {
  const type = (declared ?? '').split(';')[0].trim().toLowerCase();
  if (/^image\/[a-z0-9.+-]+$/.test(type)) return type;
  const sniffed = SIGNATURES.find(({ bytes }) => bytes.every((b, i) => body[i] === b));
  return sniffed?.type ?? null;
}

/** The icon as a data: URL, or null when it is not an http(s) or data: image or is too large. */
export async function faviconDataUrl(url: string, fetchIcon: FaviconFetch): Promise<string | null> {
  if (/^data:image\/[a-z0-9.+-]+[;,]/i.test(url)) return url.length <= MAX_FAVICON_BYTES * 2 ? url : null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  try {
    const res = await fetchIcon(parsed.href, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) return null;
    if (Number(res.headers.get('content-length') ?? 0) > MAX_FAVICON_BYTES) return null;
    const body = new Uint8Array(await res.arrayBuffer());
    if (body.byteLength === 0 || body.byteLength > MAX_FAVICON_BYTES) return null;
    const type = imageType(res.headers.get('content-type'), body);
    return type ? `data:${type};base64,${Buffer.from(body).toString('base64')}` : null;
  } catch {
    // An icon that cannot be fetched leaves the tab's default icon.
    return null;
  }
}
