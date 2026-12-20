import { describe, expect, it, vi } from 'vitest';
import { MAX_FAVICON_BYTES, faviconDataUrl } from '../favicon.js';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ICO = [0x00, 0x00, 0x01, 0x00, 0x01, 0x00];

function answer(body: number[] | string, headers: Record<string, string> = {}, status = 200) {
  const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body);
  return vi.fn(async (_url: string, _init: { signal: AbortSignal }) => new Response(bytes, { status, headers }));
}

describe('faviconDataUrl', () => {
  it('turns a declared image into a data: URL, fetched once at its own address', async () => {
    const fetchIcon = answer(PNG, { 'content-type': 'image/png; charset=binary' });
    const url = await faviconDataUrl('https://example.com/favicon.png', fetchIcon);
    expect(url).toBe(`data:image/png;base64,${Buffer.from(PNG).toString('base64')}`);
    expect(fetchIcon).toHaveBeenCalledTimes(1);
    expect(fetchIcon.mock.calls[0][0]).toBe('https://example.com/favicon.png');
  });

  it('reads the type off the bytes when the server sends an icon as octet-stream', async () => {
    const url = await faviconDataUrl('http://router.local/favicon.ico', answer(ICO, { 'content-type': 'application/octet-stream' }));
    expect(url).toMatch(/^data:image\/x-icon;base64,/);
  });

  it('refuses a body that is not an image', async () => {
    expect(await faviconDataUrl('https://example.com/favicon.ico', answer('<html>not found</html>', { 'content-type': 'text/html' }))).toBeNull();
  });

  it('refuses an icon over the size cap, by header or by body', async () => {
    const big = new Array(MAX_FAVICON_BYTES + 1).fill(0);
    expect(await faviconDataUrl('https://example.com/a.png', answer(PNG, { 'content-type': 'image/png', 'content-length': String(MAX_FAVICON_BYTES + 1) }))).toBeNull();
    expect(await faviconDataUrl('https://example.com/a.png', answer(big, { 'content-type': 'image/png' }))).toBeNull();
  });

  it('refuses a failed answer and a fetch that throws', async () => {
    expect(await faviconDataUrl('https://example.com/a.png', answer(PNG, { 'content-type': 'image/png' }, 404))).toBeNull();
    expect(await faviconDataUrl('https://example.com/a.png', vi.fn(async (_url: string, _init: { signal: AbortSignal }): Promise<Response> => { throw new Error('offline'); }))).toBeNull();
  });

  it('fetches only http and https addresses and passes data: images through', async () => {
    const fetchIcon = answer(PNG, { 'content-type': 'image/png' });
    expect(await faviconDataUrl('file:///etc/passwd', fetchIcon)).toBeNull();
    expect(await faviconDataUrl('chrome://favicon/x', fetchIcon)).toBeNull();
    expect(await faviconDataUrl('not a url', fetchIcon)).toBeNull();
    expect(await faviconDataUrl('data:text/html,<script>1</script>', fetchIcon)).toBeNull();
    expect(await faviconDataUrl('data:image/png;base64,AAAA', fetchIcon)).toBe('data:image/png;base64,AAAA');
    expect(fetchIcon).not.toHaveBeenCalled();
  });
});
