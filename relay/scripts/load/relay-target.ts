import type { RelayHealth, RelayProcess, MemoryReading } from './relay-process.ts';

const HEALTH_TIMEOUT_MS = 5000;
const MIB = 1024 * 1024;

export function healthUrl(relayUrl: string): string {
  const url = new URL(relayUrl);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  return `${url.href.replace(/\/+$/, '')}/health`;
}

/** Accept status-only health and any measured values older relays still return. */
function publicHealth(value: unknown): RelayHealth | null {
  if (!value || typeof value !== 'object' || !('status' in value) || value.status !== 'ok') return null;
  const health: RelayHealth = { status: 'ok' };
  for (const key of ['sockets', 'links', 'rssMiB', 'eventLoopP99Ms'] as const) {
    const metric = (value as Record<string, unknown>)[key];
    if (typeof metric === 'number' && Number.isFinite(metric) && metric >= 0) health[key] = metric;
  }
  return health;
}

/** Only the local child exposes diagnostics. Remote samples use one public health read per interval. */
export async function attachRelay(relayUrl: string): Promise<RelayProcess> {
  const url = healthUrl(relayUrl);
  let latest: MemoryReading | null = null;
  const health = async (): Promise<RelayHealth | null> => {
    latest = null;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS), redirect: 'error' });
      const reading = res.ok ? publicHealth(await res.json()) : null;
      if (reading?.rssMiB !== undefined) latest = { rss: reading.rssMiB * MIB };
      return reading;
    } catch {
      return null;
    }
  };
  const first = await health();
  if (!first) throw new Error('the relay did not answer its health check (check --relay-url, the proxy, and that the certificate is trusted; for a private CA set NODE_EXTRA_CA_CERTS)');
  return {
    port: Number(new URL(relayUrl).port) || (relayUrl.startsWith('wss:') ? 443 : 80),
    base: relayUrl,
    pid: null,
    memory: () => latest,
    logCounts: () => ({}),
    health,
    stop: async () => null,
  };
}
