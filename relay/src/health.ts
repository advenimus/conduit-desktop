import type { IncomingMessage, ServerResponse } from 'node:http';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { addressKey, clientAddress, loopback } from './client-address.ts';
import type { RelayConfig } from './config.ts';
import { LAG_RESOLUTION_MS, lagPastResolutionMs } from './event-loop-lag.ts';
import { keyedBuckets, tokenBucket } from './token-bucket.ts';

const SAMPLE_MS = 5_000;
const HEALTH_CLIENTS_MAX = 2048;
const CLIENT_BURST = 10;
const GLOBAL_BURST = 100;
const OK = JSON.stringify({ status: 'ok' });
const UNAVAILABLE = JSON.stringify({ status: 'unavailable' });
const HEADERS = { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

function respond(res: ServerResponse, ready: boolean) {
  res.writeHead(ready ? 200 : 503, HEADERS);
  res.end(ready ? OK : UNAVAILABLE);
}

/** Only the timer advances the measurement window. Health readers never reset it. */
export function createHealth(config: RelayConfig, now: () => number) {
  const lag = monitorEventLoopDelay({ resolution: LAG_RESOLUTION_MS });
  const clients = keyedBuckets(CLIENT_BURST, 1_000, now, HEALTH_CLIENTS_MAX);
  const total = tokenBucket(GLOBAL_BURST, 10, now);
  let lagMs = 0;
  lag.enable();
  const timer = setInterval(() => {
    lagMs = lagPastResolutionMs(lag.percentile(99));
    lag.reset();
    clients.sweep();
  }, SAMPLE_MS);
  timer.unref();

  return {
    stop() {
      clearInterval(timer);
      lag.disable();
    },
    /** Capacity is a readiness signal. The local container probe must not evict a full relay. */
    serve(req: IncomingMessage, res: ServerResponse, path: string, draining: boolean, sockets: number, links: number): boolean {
      if (req.method !== 'GET') return false;
      const peer = req.socket.remoteAddress;
      const live = !draining && lagMs <= config.unhealthyLagMs;
      if (path === config.basePath + '/live' && loopback(peer)) {
        respond(res, live);
        return true;
      }
      if (path === config.basePath + '/diagnostics' && config.testDiagnostics && loopback(config.host) && loopback(peer)) {
        res.writeHead(live ? 200 : 503, HEADERS);
        res.end(JSON.stringify({
          status: live ? 'ok' : draining ? 'draining' : 'lagging',
          sockets, links, rssMiB: Math.round(process.memoryUsage.rss() / 1024 / 1024), eventLoopP99Ms: lagMs,
        }));
        return true;
      }
      if (path !== config.basePath + '/health') return false;
      const address = clientAddress(peer, req.headers['x-forwarded-for'], config.trustedProxies);
      if (!clients.take(addressKey(address)) || !total.take()) {
        res.writeHead(429, { 'cache-control': 'no-store', 'retry-after': '1' });
        res.end();
        return true;
      }
      respond(res, live && sockets < config.maxSockets);
      return true;
    },
  };
}
