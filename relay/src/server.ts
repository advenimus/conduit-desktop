import http, { STATUS_CODES } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Socket } from 'node:net';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { LAG_RESOLUTION_MS, lagPastResolutionMs } from './event-loop-lag.ts';
import { type WebSocket, WebSocketServer } from 'ws';
import { createAccessCache } from './access-cache.ts';
import { createGate, type Admission } from './admission.ts';
import { appwriteBackend, type Backend } from './appwrite.ts';
import { createCallLimiter } from './call-limiter.ts';
import type { RelayConfig } from './config.ts';
import { Hub, LOOKUP_LANE, type Member, type Port } from './hub.ts';
import { CLOSE, closeForVerdict, expiryDelay, parseControl, recheckDelay, refreshWait, refusalRetry, REVOKE, revokeStatus } from './link-policy.ts';
import { parseLinkRequest, parseRevokeRequest, type LinkRequest } from './link-request.ts';
import { answerPings } from './pings.ts';
import { jsonLog, type Log } from './log.ts';
import { readLookupCredential } from './lookup-credential.ts';
import { createRevokedLinks } from './revoked-links.ts';
import { keyedBuckets } from './token-bucket.ts';

export const MAX_FRAME_BYTES = 65_544;
/** The host's frames for a lookup carry one more byte in front, the lane. */
const MAX_HOST_FRAME_BYTES = MAX_FRAME_BYTES + 1;
const CLOSE_TOO_BIG = 1009;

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
    missBurst: config.accessMissBurst,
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
  const revokeBudget = keyedBuckets(REVOKE.burst, REVOKE.refillMs, now);
  const revoked = createRevokedLinks({ keepMs: REVOKE.rememberMs, now });
  const gate = createGate({
    backend,
    limiter,
    cache,
    now,
    socketsOf: (u) => hub.socketsOf(u),
    maxSocketsPerUser: config.maxSocketsPerUser,
    takeRevoke: (u) => revokeBudget.take(u),
  });
  const sessions = new Set<Session>();
  const counters = { forwarded: 0, dropped: 0, limited: 0 };
  let pendingUpgrades = 0;
  let draining = false;
  const lag = monitorEventLoopDelay({ resolution: LAG_RESOLUTION_MS });
  lag.enable();

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_HOST_FRAME_BYTES, perMessageDeflate: false, clientTracking: false, autoPong: false });

  const forward = (member: Member, bytes: Buffer) => {
    const result = hub.forward(member, bytes);
    if (result === 'sent') counters.forwarded += 1;
    else if (result === 'limited') counters.limited += 1;
    else counters.dropped += 1;
  };

  const closeSession = (s: Session, code: number, reason: string) => {
    if (s.ws.readyState === s.ws.OPEN) s.ws.close(code, reason);
  };

  const scheduleExpiry = (s: Session) => {
    clearTimeout(s.expiryTimer);
    s.expiryTimer = setTimeout(() => closeSession(s, CLOSE.session, 'session expired'), expiryDelay(s.expiresAt, config.expiryGraceMs, now()));
  };

  const scheduleRecheck = (s: Session) => {
    if (s.closed) return;
    s.recheckTimer = setTimeout(() => {
      void gate
        .recheck(s.member.userId, s.jwt, s.member.hostId, s.member.linkId)
        .then((verdict) => {
          const close = closeForVerdict(verdict);
          if (close === null) return scheduleRecheck(s);
          log('recheck-refused', { code: close.code });
          closeSession(s, close.code, close.reason);
        })
        .catch(() => scheduleRecheck(s));
    }, recheckDelay(config.recheckMs, random));
  };

  const refresh = async (s: Session, jwt: string) => {
    const wait = refreshWait(s.lastRefreshAt, config.refreshIntervalMs, now());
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
    const msg = parseControl(data);
    if (msg === null) return closeSession(s, CLOSE.policy, 'unknown control message');
    void refresh(s, msg.jwt).catch(() => {});
  };

  const onOpen = (ws: WebSocket, req: LinkRequest, admitted: Extract<Admission, { ok: true }>) => {
    if (revoked.has(admitted.userId, req.linkId)) {
      log('link-refused', { status: CLOSE.link, reason: 'removed' });
      return ws.close(CLOSE.link, 'link removed');
    }
    const member: Member = { userId: admitted.userId, hostId: req.hostId, linkId: req.linkId, role: req.role, port: wsPort(ws) };
    const s: Session = { member, ws, jwt: admitted.jwt, expiresAt: admitted.expiresAt, alive: true, refreshing: false, lastRefreshAt: -Infinity, closed: false };
    sessions.add(s);
    ws.on('pong', () => (s.alive = true));
    answerPings(ws, config.backpressureBytes);
    ws.on('error', () => ws.terminate());
    ws.on('message', (data, isBinary) => {
      const bytes = data as Buffer;
      if (!isBinary) return onControl(s, bytes);
      const limit = member.role === 'host' && bytes[0] === LOOKUP_LANE ? MAX_HOST_FRAME_BYTES : MAX_FRAME_BYTES;
      if (bytes.length > limit) return closeSession(s, CLOSE_TOO_BIG, 'frame too big');
      forward(member, bytes);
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

  /**
   * A notification extension's short look at its host: its credential names the user, host and link,
   * and it joins only while that host is on the relay, whose own session the relay checks. So a
   * removed link, a lapsed plan or an ended session leaves nothing for a lookup to reach.
   */
  const admitLookup = (req: LinkRequest): { ok: true; userId: string } | { ok: false; status: 401 | 404 | 409 | 429 } => {
    const claims = config.lookupKey && req.credential ? readLookupCredential(req.credential, config.lookupKey, now()) : null;
    if (claims === null || claims.hostId !== req.hostId || claims.linkId !== req.linkId) return { ok: false, status: 401 };
    if (revoked.has(claims.userId, req.linkId)) return { ok: false, status: 404 };
    if (!hub.hostOn({ userId: claims.userId, hostId: req.hostId, linkId: req.linkId })) return { ok: false, status: 409 };
    if (hub.socketsOf(claims.userId) >= config.maxSocketsPerUser) return { ok: false, status: 429 };
    return { ok: true, userId: claims.userId };
  };

  const onLookup = (ws: WebSocket, req: LinkRequest, userId: string) => {
    const member: Member = { userId, hostId: req.hostId, linkId: req.linkId, role: 'lookup', port: wsPort(ws) };
    if (!hub.hostOn(member)) return ws.close(1000, 'host left');
    const s: Session = { member, ws, jwt: '', expiresAt: now() + config.lookupMaxMs, alive: true, refreshing: false, lastRefreshAt: -Infinity, closed: false };
    sessions.add(s);
    ws.on('pong', () => (s.alive = true));
    answerPings(ws, config.backpressureBytes);
    ws.on('error', () => ws.terminate());
    ws.on('message', (data, isBinary) => {
      const bytes = data as Buffer;
      if (!isBinary) return closeSession(s, CLOSE.policy, 'unknown control message');
      if (bytes.length > MAX_FRAME_BYTES) return closeSession(s, CLOSE_TOO_BIG, 'frame too big');
      forward(member, bytes);
    });
    ws.on('close', (code) => {
      s.closed = true;
      sessions.delete(s);
      clearTimeout(s.expiryTimer);
      hub.leave(member);
      log('link-closed', { code, role: member.role });
    });
    hub.join(member);
    s.expiryTimer = setTimeout(() => closeSession(s, 1000, 'lookup over'), config.lookupMaxMs);
  };

  const health = (res: http.ServerResponse) => {
    const lagMs = lagPastResolutionMs(lag.percentile(99));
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

  const answer = (res: http.ServerResponse, status: number, retryAfterSeconds?: number) => {
    if (res.headersSent) return;
    res.writeHead(status, retryAfterSeconds === undefined ? {} : { 'retry-after': String(retryAfterSeconds) }).end();
  };

  /** A device that removed a link asks to cut it now, with its own session; only links the backend no longer has are cut. */
  const revoke = (req: http.IncomingMessage, res: http.ServerResponse, linkId: string, jwt: string | null) => {
    req.resume();
    if (draining) return answer(res, 503, config.retryAfterSeconds);
    void gate.revoke(jwt, linkId).then(
      (r) => {
        if (r.ok && r.removed) {
          revoked.add(r.userId, linkId);
          log('link-revoked', { cut: hub.cut(r.userId, linkId, CLOSE.link, 'link removed') });
        }
        const status = revokeStatus(r);
        answer(res, status, refusalRetry(status, config.retryAfterSeconds));
      },
      () => answer(res, 500),
    );
  };

  const server = http.createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://relay.invalid').pathname;
    if (req.method === 'GET' && path === `${config.basePath}/health`) return health(res);
    const revokeReq = parseRevokeRequest(req.method, req.url ?? '/', req.headers.authorization, config.basePath);
    if (revokeReq) return revoke(req, res, revokeReq.linkId, revokeReq.jwt);
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not found"}');
  });

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const parsed = parseLinkRequest(req.url ?? '', req.headers.authorization, config.basePath);
    if (parsed === null) return refuse(socket, 404);
    if (draining || hub.socketCount + pendingUpgrades >= config.maxSockets) return refuse(socket, 503, config.retryAfterSeconds);
    if (parsed.role === 'lookup') {
      const lookup = admitLookup(parsed);
      if (!lookup.ok) {
        log('link-refused', { status: lookup.status, reason: 'lookup' });
        return refuse(socket, lookup.status, refusalRetry(lookup.status, config.retryAfterSeconds));
      }
      return wss.handleUpgrade(req, socket, head, (ws) => onLookup(ws, parsed, lookup.userId));
    }
    pendingUpgrades += 1;
    void gate
      .admit(parsed)
      .finally(() => (pendingUpgrades -= 1))
      .then(
        (admission) => {
          if (!admission.ok) {
            log('link-refused', { status: admission.status, reason: admission.reason });
            return refuse(socket, admission.status, refusalRetry(admission.status, config.retryAfterSeconds));
          }
          if (socket.destroyed) return;
          if (draining) return refuse(socket, 503, config.retryAfterSeconds);
          // Again here, where joining the hub is synchronous: the gate's check came before its backend calls.
          if (hub.socketsOf(admission.userId) >= config.maxSocketsPerUser) {
            log('link-refused', { status: 429, reason: 'user-limit' });
            return refuse(socket, 429, config.retryAfterSeconds);
          }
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
  const sweeper = setInterval(() => {
    cache.sweep();
    revoked.sweep();
    revokeBudget.sweep();
  }, Math.max(1_000, config.accessCacheMs));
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
