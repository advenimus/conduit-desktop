/** Where the relay is: beside the backend, at its address plus /relay, over WebSocket. */

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

export interface RelayBaseInputs {
  appwriteEndpoint: string;
  preview: boolean;
  packaged: boolean;
  /** CONDUIT_DEV_RELAY_URL: test runs start their own relay on a loopback port. */
  override: string | undefined;
}

function asWebSocket(url: URL): string {
  const protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

function loopbackOverride(raw: string | undefined): string | null {
  let url: URL;
  try {
    url = new URL(raw ?? '');
  } catch {
    return null;
  }
  if (!['ws:', 'http:'].includes(url.protocol) || !LOOPBACK_HOSTS.has(url.hostname)) return null;
  return asWebSocket(url);
}

export function relayBase(inputs: RelayBaseInputs): string {
  const override = inputs.preview && !inputs.packaged ? loopbackOverride(inputs.override) : null;
  return override ?? `${asWebSocket(new URL(inputs.appwriteEndpoint))}/relay`;
}

export function relayLinkUrl(base: string, target: { host: string; link: string; role: 'host' | 'remote' }): string {
  const url = new URL(`${base}/link`);
  url.searchParams.set('host', target.host);
  url.searchParams.set('link', target.link);
  url.searchParams.set('role', target.role);
  return url.href;
}

/** Where a device that removed a link asks the relay to cut it: the same place, over HTTP. */
export function relayRevokeUrl(base: string, linkId: string): string {
  const url = new URL(`${base}/revoke`);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  url.searchParams.set('link', linkId);
  return url.href;
}
