import http, { STATUS_CODES } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Socket } from 'node:net';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { type WebSocket, WebSocketServer } from 'ws';
import { createAccessCache } from './access-cache.ts';
import { createGate, type Admission } from './admission.ts';
import { appwriteBackend, type Backend } from './appwrite.ts';
import { createCallLimiter } from './call-limiter.ts';
import type { RelayConfig } from './config.ts';
import { Hub, type Member, type Port } from './hub.ts';
import { parseLinkRequest, type LinkRequest } from './link-request.ts';
import { jsonLog, type Log } from './log.ts';

export const MAX_FRAME_BYTES = 65_544;
const MAX_CONTROL_BYTES = 8 * 1024;
const MAX_TIMER_MS = 2_147_483_647;

export const CLOSE = {
  restart: 1012,
  policy: 1008,
  session: 4401,
  plan: 4403,
  link: 4404,
} as const;

export interface Relay {
  port: number;
  /** Stops accepting, then closes every link with 1012 spread over `spreadMs` so clients come back apart. */
  stop(opts?: { spreadMs?: number }): Promise<void>;
  stats(): { sockets: number; links: number; forwarded: number; dropped: number; limited: number };
}

export interface RelayDeps {
  backend?: Backend;
  log?: Log;
  now?: () => number;
  random?: () => number;
}

interface Session {
  member: Member;
  ws: WebSocket;
  jwt: string;
  expiresAt: number;
  alive: boolean;
  refreshing: boolean;
  lastRefreshAt: number;
  closed: boolean;
  expiryTimer?: NodeJS.Timeout;
  recheckTimer?: NodeJS.Timeout;
}

function wsPort(ws: WebSocket): Port {
  return {
    send(data) {
      if (ws.readyState === ws.OPEN) ws.send(data, { binary: typeof data !== 'string' });
    },
    get buffered() {
      return ws.bufferedAmount;
    },
    pause: () => ws.pause(),
    resume: () => ws.resume(),
    onDrain(cb) {
      // ws has no drain event of its own; its underlying TCP socket does (ws is pinned).
      const raw = (ws as unknown as { _socket?: Socket })._socket;
      if (!raw || raw.writableLength === 0) queueMicrotask(cb);
      else raw.once('drain', cb);
    },
    close(code, reason) {
      if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close(code, reason);
    },
  };
}

function refuse(socket: Duplex, status: number, retryAfterSeconds?: number): void {
  if (socket.destroyed) return;
  const retry = retryAfterSeconds === undefined ? '' : `Retry-After: ${retryAfterSeconds}\r\n`;
  socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status] ?? 'Error'}\r\nConnection: close\r\nContent-Length: 0\r\n${retry}\r\n`);
}

export async function startRelay(config: RelayConfig, deps: RelayDeps = {}): Promise<Relay> {
  const log = deps.log ?? jsonLog;
  const now = deps.now ?? Date.now;
  const random = deps.random ?? Math.random;
  const backend =
    deps.backend ??
    appwriteBackend({ endpoint: config.appwriteEndpoint, project: config.appwriteProject, functionId: config.apiFunctionId, timeoutMs: config.appwriteTimeoutMs });
  const limiter = createCallLimiter(config.appwriteConcurrency, config.appwriteQueue);
  const cache = createAccessCache({
    ttlMs: config.accessCacheMs,
    missRefreshMs: config.accessMissRefreshMs,
    now,
    load: (jwt) => limiter.run(() => backend.access(jwt)),
  });
  const hub = new Hub({
    backpressureBytes: config.backpressureBytes,
    stuckReaderMs: config.stuckReaderMs,
    handshakeBurst: config.handshakeBurst,
    handshakeRefillMs: config.handshakeRefillMs,
    now,
    setTimer: (fn, ms) => {
      const t = setTimeout(fn, ms);
      return { cancel: () => clearTimeout(t) };
    },
  });
  const gate = createGate({ backend, limiter, cache, now, socketsOf: (u) => hub.socketsOf(u), maxSocketsPerUser: config.maxSocketsPerUser });
  const sessions = new Set<Session>();
  const counters = { forwarded: 0, dropped: 0, limited: 0 };
  let pendingUpgrades = 0;
  let draining = false;
  const lag = monitorEventLoopDelay({ resolution: 20 });
  lag.enable();

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES, perMessageDeflate: false, clientTracking: false });

  const closeSession = (s: Session, code: number, reason: string) => {
    if (s.ws.readyState === s.ws.OPEN) s.ws.close(code, reason);
  };

  const scheduleExpiry = (s: Session) => {
    clearTimeout(s.expiryTimer);
    const ms = Math.min(MAX_TIMER_MS, Math.max(0, s.expiresAt + config.expiryGraceMs - now()));
    s.expiryTimer = setTimeout(() => closeSession(s, CLOSE.session, 'session expired'), ms);
  };

  const scheduleRecheck = (s: Session) => {
    if (s.closed) return;
    const ms = Math.round(config.recheckMs * (0.75 + random() / 2));
    s.recheckTimer = setTimeout(() => {
      void gate
        .recheck(s.member.userId, s.jwt, s.member.hostId, s.member.linkId)
        .then((verdict) => {
          if (verdict.ok || verdict.status === 'unknown') return scheduleRecheck(s);
          const code = verdict.status === 401 ? CLOSE.session : verdict.status === 403 ? CLOSE.plan : CLOSE.link;
          log('recheck-refused', { code });
          closeSession(s, code, verdict.status === 401 ? 'session ended' : verdict.status === 403 ? 'plan' : 'link removed');
        })
        .catch(() => scheduleRecheck(s));
    }, ms);
  };

  const refresh = async (s: Session, jwt: string) => {
    const wait = s.lastRefreshAt + config.refreshIntervalMs - now();
    if (s.refreshing || wait > 0) {
      s.ws.send(JSON.stringify({ type: 'busy', retryAfterMs: Math.max(1, wait) }));
      return;
    }
    s.refreshing = true;
    s.lastRefreshAt = now();
    try {
      const result = await gate.refresh(s.member.userId, jwt);
      if (s.closed) return;
      if (result.ok) {
        s.jwt = jwt;
        s.expiresAt = result.expiresAt;
        scheduleExpiry(s);
        s.ws.send(JSON.stringify({ type: 'session', expiresAt: s.expiresAt }));
      } else if (result.status === 401) {
        closeSession(s, CLOSE.session, 'session refused');
      } else {
        s.ws.send(JSON.stringify({ type: 'busy', retryAfterMs: config.retryAfterSeconds * 1000 }));
      }
    } finally {
      s.refreshing = false;
    }
  };

  const onControl = (s: Session, data: Buffer) => {
    let msg: { type?: unknown; jwt?: unknown } | null = null;
    if (data.length <= MAX_CONTROL_BYTES) {
      try {
        msg = JSON.parse(data.toString('utf8')) as { type?: unknown; jwt?: unknown };
      } catch {
        msg = null;
      }
    }
    if (msg?.type === 'refresh' && typeof msg.jwt === 'string') return void refresh(s, msg.jwt).catch(() => {});
    closeSession(s, CLOSE.policy, 'unknown control message');
  };

  const onOpen = (ws: WebSocket, req: LinkRequest, admitted: Extract<Admission, { ok: true }>) => {
    const member: Member = { userId: admitted.userId, hostId: req.hostId, linkId: req.linkId, role: req.role, port: wsPort(ws) };
    const s: Session = { member, ws, jwt: admitted.jwt, expiresAt: admitted.expiresAt, alive: true, refreshing: false, lastRefreshAt: -Infinity, closed: false };
    sessions.add(s);
    ws.on('pong', () => (s.alive = true));
    ws.on('error', () => ws.terminate());
    ws.on('message', (data, isBinary) => {
      const bytes = data as Buffer;
      if (!isBinary) return onControl(s, bytes);
      const result = hub.forward(member, bytes);
      if (result === 'sent') counters.forwarded += 1;
      else if (result === 'limited') counters.limited += 1;
      else counters.dropped += 1;
    });
    ws.on('close', (code) => {
      s.closed = true;
      sessions.delete(s);
      clearTimeout(s.expiryTimer);
      clearTimeout(s.recheckTimer);
      hub.leave(member);
      log('link-closed', { code, role: member.role });
    });
    ws.send(JSON.stringify({ type: 'session', expiresAt: s.expiresAt }));
    hub.join(member);
    scheduleExpiry(s);
    scheduleRecheck(s);
  };

  const health = (res: http.ServerResponse) => {
    const lagMs = Math.round(lag.percentile(99) / 1e6);
    lag.reset();
    const healthy = !draining && lagMs <= config.unhealthyLagMs;
    res.writeHead(healthy ? 200 : 503, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(
      JSON.stringify({
        status: healthy ? 'ok' : draining ? 'draining' : 'lagging',
        sockets: hub.socketCount,
        links: hub.linkCount,
        backendCallsActive: limiter.active,
        backendCallsWaiting: limiter.waiting,
        rssMiB: Math.round(process.memoryUsage().rss / 1024 / 1024),
        eventLoopP99Ms: lagMs,
      }),
    );
  };

  const server = http.createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://relay.invalid').pathname;
    if (req.method === 'GET' && path === `${config.basePath}/health`) return health(res);
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not found"}');
  });

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const parsed = parseLinkRequest(req.url ?? '', req.headers.authorization, config.basePath);
    if (parsed === null) return refuse(socket, 404);
    if (draining || hub.socketCount + pendingUpgrades >= config.maxSockets) return refuse(socket, 503, config.retryAfterSeconds);
    pendingUpgrades += 1;
    void gate
      .admit(parsed)
      .finally(() => (pendingUpgrades -= 1))
      .then(
        (admission) => {
          if (!admission.ok) {
            const retry = admission.status === 503 || admission.status === 429 ? config.retryAfterSeconds : undefined;
            log('link-refused', { status: admission.status, reason: admission.reason });
            return refuse(socket, admission.status, retry);
          }
          if (socket.destroyed) return;
          if (draining) return refuse(socket, 503, config.retryAfterSeconds);
          wss.handleUpgrade(req, socket, head, (ws) => onOpen(ws, parsed, admission));
        },
        () => {
          log('link-refused', { status: 500, reason: 'error' });
          refuse(socket, 500);
        },
      );
  });

  const heartbeat = setInterval(() => {
    for (const s of sessions) {
      if (!s.alive) {
        s.ws.terminate();
        continue;
      }
      s.alive = false;
      s.ws.ping();
    }
  }, config.pingMs);
  const sweeper = setInterval(() => cache.sweep(), Math.max(1_000, config.accessCacheMs));
  const statsTimer = setInterval(() => log('stats', { sockets: hub.socketCount, links: hub.linkCount, ...counters }), 60_000);
  statsTimer.unref();

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => resolve());
  });
  const port = (server.address() as { port: number }).port;
  log('listening', { port });

  return {
    port,
    stats: () => ({ sockets: hub.socketCount, links: hub.linkCount, ...counters }),
    async stop({ spreadMs = config.shutdownSpreadMs } = {}) {
      draining = true;
      clearInterval(heartbeat);
      clearInterval(sweeper);
      clearInterval(statsTimer);
      const open = [...sessions];
      await Promise.all(
        open.map(
          (s, i) =>
            new Promise<void>((resolve) => {
              const at = open.length > 1 ? Math.round((spreadMs * i) / (open.length - 1)) : 0;
              s.ws.once('close', () => resolve());
              setTimeout(() => {
                closeSession(s, CLOSE.restart, 'relay restarting');
                setTimeout(() => {
                  s.ws.terminate();
                  resolve();
                }, 2_000).unref();
              }, at);
            }),
        ),
      );
      lag.disable();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      log('stopped', {});
    },
  };
}
