import type { RelayHealth, RelayProcess, MemoryReading } from './relay-process.ts';

const POLL_MS = 1000;
const HEALTH_TIMEOUT_MS = 5000;
const MIB = 1024 * 1024;

export function healthUrl(relayUrl: string): string {
  const url = new URL(relayUrl);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  return `${url.href.replace(/\/+$/, '')}/health`;
}

/** A relay that is already running somewhere else: its memory comes from its health answer, so only RSS is known. */
export async function attachRelay(relayUrl: string): Promise<RelayProcess> {
  const url = healthUrl(relayUrl);
  const health = async (): Promise<RelayHealth | null> => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS) });
      return res.ok ? ((await res.json()) as RelayHealth) : null;
    } catch {
      return null;
    }
  };
  const first = await health();
  if (!first) throw new Error('the relay did not answer its health check (check --relay-url, the proxy, and that the certificate is trusted; for a private CA set NODE_EXTRA_CA_CERTS)');
  let latest: MemoryReading | null = null;
  const read = async () => {
    const h = await health();
    if (h) latest = { rss: h.rssMiB * MIB, heapUsed: 0, heapTotal: 0, external: 0, arrayBuffers: 0, heapAfterGc: null, cpuMs: 0, handles: 0 };
  };
  await read();
  const timer = setInterval(() => void read(), POLL_MS);
  timer.unref();
  return {
    port: Number(new URL(relayUrl).port) || (relayUrl.startsWith('wss:') ? 443 : 80),
    base: relayUrl,
    pid: null,
    memory: () => latest,
    logCounts: () => ({}),
    health,
    async stop() {
      clearInterval(timer);
      return null;
    },
  };
}
