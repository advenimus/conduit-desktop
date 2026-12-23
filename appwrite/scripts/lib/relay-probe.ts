/** Safe for a public monitor. No credentials, query parameters, redirects, or logging of the body. */
export async function probeRelay(endpoint: string, get: typeof fetch = fetch): Promise<void> {
  const url = new URL(endpoint);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
    url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/health')) {
    throw new Error('Expected a public HTTPS health URL or a loopback test URL');
  }
  const res = await get(url, { redirect: 'error', signal: AbortSignal.timeout(5_000), cache: 'no-store' });
  if (res.status === 429) throw new Error('Relay monitor throttled');
  if (res.status !== 200) throw new Error('Relay unavailable (HTTP ' + res.status + ')');
  const body = await res.json();
  if (res.headers.get('cache-control') !== 'no-store' || body?.status !== 'ok' || Object.keys(body).length !== 1) {
    throw new Error('Unexpected public health contract');
  }
}
