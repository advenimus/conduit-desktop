import { randomBytes } from 'node:crypto';
import http, { STATUS_CODES } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Socket } from 'node:net';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { addressKey, clientAddress } from './client-address.ts';
import { LAG_RESOLUTION_MS, lagPastResolutionMs } from './event-loop-lag.ts';
import { type WebSocket, WebSocketServer } from 'ws';
import { createGate } from './admission.ts';
import type { RelayConfig } from './config.ts';
import { CLOSE_SLOW_READER, Hub, LOOKUP_LANE, type Member, type Port } from './hub.ts';
import { CLOSE, CONTROL, closeForRenewal, controlRefillMs, expiryDelay, parseControl, refreshWait, refusalRetry, REVOKE, revokeStatus } from './link-policy.ts';
import { parseLinkRequest, parseRevokeRequest, requestPath, type LinkRequest } from './link-request.ts';
import { answerPings } from './pings.ts';
import { jsonLog, type Log } from './log.ts';
import { readLookupCredential } from './lookup-credential.ts';
import type { RelayToken } from './relay-token.ts';
import { createRevokedLinks } from './revoked-links.ts';
import { keyedBuckets, tokenBucket, type TokenBucket } from './token-bucket.ts';

export const MAX_FRAME_BYTES = 65_544;
/** The host's frames for a lookup carry one more byte in front, the lane. */
const MAX_HOST_FRAME_BYTES = MAX_FRAME_BYTES + 1;
const CLOSE_TOO_BIG = 1009;
const CLOSE_INTERNAL = 1011;
const SWEEP_MS = 60_000;
const PING_TAG_BYTES = 8;

export interface Relay {
  port: number;
  /** Stops accepting, then closes every link with 1012 spread over `spreadMs` so clients come back apart. */
  stop(opts?: { spreadMs?: number }): Promise<void>;
  stats(): { sockets: number; links: number; forwarded: number; dropped: number; limited: number };
}

export interface RelayDeps {
  log?: Log;
  now?: () => number;
}

interface Session {
  member: Member;
  ws: WebSocket;
  /** When the relay token the socket last proved itself with was issued (ms); 0 for a lookup. */
  issuedAt: number;
  expiresAt: number;
  /** Whether the socket answered the last ping: a pong that echoes `pingTag`, which only a reader can see. */
  alive: boolean;
  pingTag: Buffer | null;
  lastRefreshAt: number;
  /** Text messages the socket may still send now. */
  controls: TokenBucket;
  expiryTimer?: NodeJS.Timeout;
}

function wsPort(ws: WebSocket, limitBytes: number): Port {
  return {
    send(data) {
      if (ws.readyState !== ws.OPEN) return;
      // A control message has no sender to pause, so a socket too far behind to take one is closed.
      if (typeof data === 'string' && ws.bufferedAmount >= limitBytes) return ws.close(CLOSE_SLOW_READER, 'reader too slow');
      ws.send(data, { binary: typeof data !== 'string' });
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

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.join(', ') : value;
}

export async function startRelay(config: RelayConfig, deps: RelayDeps = {}): Promise<Relay> {
  const log = deps.log ?? jsonLog;
  const now = deps.now ?? Date.now;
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
  const upgradeBudget = keyedBuckets(config.upgradeBurst, config.upgradeRefillMs, now);
  const revoked = createRevokedLinks({ keepMs: REVOKE.rememberMs, max: REVOKE.max, now });
  const gate = createGate({
    key: config.tokenKey,
    now,
    revoked,
    socketsOf: (u) => hub.socketsOf(u),
    maxSocketsPerUser: config.maxSocketsPerUser,
    takeRevoke: (u) => revokeBudget.take(u),
  });
  const sessions = new Map<Member, Session>();
  const counters = { forwarded: 0, dropped: 0, limited: 0 };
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

  const newSession = (member: Member, ws: WebSocket, issuedAt: number, expiresAt: number): Session => ({
    member,
    ws,
    issuedAt,
    expiresAt,
    alive: true,
    pingTag: null,
    lastRefreshAt: -Infinity,
    controls: tokenBucket(CONTROL.burst, controlRefillMs(config.refreshIntervalMs), now),
  });

  const watchLiveness = (s: Session) => {
    s.ws.on('pong', (data) => {
      if (s.pingTag?.equals(data)) s.alive = true;
    });
    answerPings(s.ws, config.backpressureBytes);
  };

  /** One message or request that throws ends only itself: the relay logs it and serves everyone else. */
  const contained = (event: string, run: () => void, fail: () => void) => {
    try {
      run();
    } catch (err) {
      log(event, { error: err instanceof Error ? err.name : 'Error' });
      fail();
    }
  };

  /** A link holds on one token until it expires, or for `sessionMaxMs`, whichever is sooner. */
  const sessionEnd = (token: RelayToken) => Math.min(token.expiresAt, now() + config.sessionMaxMs);

  const scheduleExpiry = (s: Session) => {
    clearTimeout(s.expiryTimer);
    s.expiryTimer = setTimeout(() => closeSession(s, CLOSE.session, 'session expired'), expiryDelay(s.expiresAt, config.expiryGraceMs, now()));
  };

  /** A fresh token, checked by the admission rules: it moves the expiry, and one the rules refuse ends the link. */
  const refresh = (s: Session, raw: string) => {
    const wait = refreshWait(s.lastRefreshAt, config.refreshIntervalMs, now());
    if (wait > 0) return s.member.port.send(JSON.stringify({ type: 'busy', retryAfterMs: wait }));
    s.lastRefreshAt = now();
    const renewal = gate.refresh(s.member, raw);
    if (!renewal.ok) {
      const close = closeForRenewal(renewal);
      log('refresh-refused', { code: close.code });
      return closeSession(s, close.code, close.reason);
    }
    s.issuedAt = renewal.token.issuedAt;
    s.expiresAt = sessionEnd(renewal.token);
    scheduleExpiry(s);
    s.member.port.send(JSON.stringify({ type: 'session', expiresAt: s.expiresAt }));
  };

  const onControl = (s: Session, data: Buffer) => {
    const msg = parseControl(data);
    if (msg === null) return closeSession(s, CLOSE.policy, 'unknown control message');
    if (!s.controls.take()) return closeSession(s, CLOSE.policy, 'too many control messages');
    refresh(s, msg.token);
  };

  const onOpen = (ws: WebSocket, req: LinkRequest, token: RelayToken) => {
    const member: Member = { userId: token.userId, hostId: req.hostId, linkId: req.linkId, role: req.role, port: wsPort(ws, config.backpressureBytes) };
    const s = newSession(member, ws, token.issuedAt, sessionEnd(token));
    sessions.set(member, s);
    watchLiveness(s);
    ws.on('error', () => ws.terminate());
    ws.on('message', (data, isBinary) => {
      if (ws.readyState !== ws.OPEN) return;
      const bytes = data as Buffer;
      contained(
        'message-failed',
        () => {
          if (!isBinary) return onControl(s, bytes);
          const limit = member.role === 'host' && bytes[0] === LOOKUP_LANE ? MAX_HOST_FRAME_BYTES : MAX_FRAME_BYTES;
          if (bytes.length > limit) return closeSession(s, CLOSE_TOO_BIG, 'frame too big');
          forward(member, bytes);
        },
        () => closeSession(s, CLOSE_INTERNAL, 'relay error'),
      );
    });
    ws.on('close', (code) => {
      sessions.delete(member);
      clearTimeout(s.expiryTimer);
      hub.leave(member);
      log('link-closed', { code, role: member.role });
    });
    member.port.send(JSON.stringify({ type: 'session', expiresAt: s.expiresAt }));
    hub.join(member);
    scheduleExpiry(s);
  };

  /**
   * A notification extension's short look at its host: its credential names the user, host and link,
   * and it joins only while that host is on the relay, whose own token the relay checks. So a
   * removed link, a lapsed plan or an ended session leaves nothing for a lookup to reach.
   */
  const admitLookup = (req: LinkRequest): { ok: true; userId: string } | { ok: false; status: 401 | 404 | 409 | 429 } => {
    const claims = config.lookupKey && req.token ? readLookupCredential(req.token, config.lookupKey, now()) : null;
    if (claims === null || claims.hostId !== req.hostId || claims.linkId !== req.linkId) return { ok: false, status: 401 };
    if (revoked.cutAt(claims.userId, req.linkId) !== undefined) return { ok: false, status: 404 };
    if (!hub.hostOn({ userId: claims.userId, hostId: req.hostId, linkId: req.linkId })) return { ok: false, status: 409 };
    if (hub.socketsOf(claims.userId) >= config.maxSocketsPerUser) return { ok: false, status: 429 };
    return { ok: true, userId: claims.userId };
  };

  const onLookup = (ws: WebSocket, req: LinkRequest, userId: string) => {
    const member: Member = { userId, hostId: req.hostId, linkId: req.linkId, role: 'lookup', port: wsPort(ws, config.backpressureBytes) };
    if (!hub.hostOn(member)) return ws.close(1000, 'host left');
    const s = newSession(member, ws, 0, now() + config.lookupMaxMs);
    sessions.set(member, s);
    watchLiveness(s);
    ws.on('error', () => ws.terminate());
    ws.on('message', (data, isBinary) => {
      if (ws.readyState !== ws.OPEN) return;
      const bytes = data as Buffer;
      contained(
        'message-failed',
        () => {
          if (!isBinary) return closeSession(s, CLOSE.policy, 'unknown control message');
          if (bytes.length > MAX_FRAME_BYTES) return closeSession(s, CLOSE_TOO_BIG, 'frame too big');
          forward(member, bytes);
        },
        () => closeSession(s, CLOSE_INTERNAL, 'relay error'),
      );
    });
    ws.on('close', (code) => {
      sessions.delete(member);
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
        rssMiB: Math.round(process.memoryUsage().rss / 1024 / 1024),
        eventLoopP99Ms: lagMs,
      }),
    );
  };

  const answer = (res: http.ServerResponse, status: number, retryAfterSeconds?: number) => {
    if (res.headersSent) return;
    res.writeHead(status, retryAfterSeconds === undefined ? {} : { 'retry-after': String(retryAfterSeconds) }).end();
  };

  /**
   * A device that removed a link asks to cut it now, with a relay token for that link minted after
   * the removal. Only a link the token no longer lists is cut, and of its sockets only those that
   * proved themselves with a token issued no later: a newer one listed the link, so it is live.
   */
  const revoke = (req: http.IncomingMessage, res: http.ServerResponse, linkId: string, raw: string | null) => {
    req.resume();
    if (draining) return answer(res, 503, config.retryAfterSeconds);
    const r = gate.revoke(raw, linkId);
    if (r.ok && r.removed) {
      const { userId, issuedAt } = r.token;
      revoked.add(userId, linkId, issuedAt);
      const newer = (m: Member) => m.role !== 'lookup' && (sessions.get(m)?.issuedAt ?? 0) > issuedAt;
      log('link-revoked', { cut: hub.cut(userId, linkId, CLOSE.link, 'link removed', newer) });
    }
    const status = revokeStatus(r);
    answer(res, status, refusalRetry(status, config.retryAfterSeconds));
  };

  const route = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const path = requestPath(req.url);
    if (path === null) return answer(res, 400);
    if (req.method === 'GET' && path === `${config.basePath}/health`) return health(res);
    const revokeReq = parseRevokeRequest(req.method, req.url ?? '/', req.headers.authorization, config.basePath);
    if (revokeReq) return revoke(req, res, revokeReq.linkId, revokeReq.token);
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not found"}');
  };

  const server = http.createServer((req, res) => contained('request-failed', () => route(req, res), () => answer(res, 500)));

  const upgrade = (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    const parsed = parseLinkRequest(req.url ?? '', req.headers.authorization, config.basePath);
    if (parsed === null) return refuse(socket, 404);
    const from = clientAddress(req.socket.remoteAddress, headerValue(req.headers['x-forwarded-for']), config.trustedProxies);
    if (!upgradeBudget.take(addressKey(from))) {
      log('link-refused', { status: 429, reason: 'address-limit' });
      return refuse(socket, 429, config.retryAfterSeconds);
    }
    if (draining || hub.socketCount >= config.maxSockets) return refuse(socket, 503, config.retryAfterSeconds);
    if (parsed.role === 'lookup') {
      const lookup = admitLookup(parsed);
      if (!lookup.ok) {
        log('link-refused', { status: lookup.status, reason: 'lookup' });
        return refuse(socket, lookup.status, refusalRetry(lookup.status, config.retryAfterSeconds));
      }
      return wss.handleUpgrade(req, socket, head, (ws) => onLookup(ws, parsed, lookup.userId));
    }
    // Admission asks no one, so the caps it checks still hold when the socket joins the hub below.
    const admission = gate.admit(parsed);
    if (!admission.ok) {
      log('link-refused', { status: admission.status, reason: admission.reason });
      return refuse(socket, admission.status, refusalRetry(admission.status, config.retryAfterSeconds));
    }
    wss.handleUpgrade(req, socket, head, (ws) => onOpen(ws, parsed, admission.token));
  };

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    contained('upgrade-failed', () => upgrade(req, socket, head), () => socket.destroy());
  });

  const heartbeat = setInterval(() => {
    for (const s of sessions.values()) {
      if (!s.alive) {
        s.ws.terminate();
        continue;
      }
      s.alive = false;
      s.pingTag = randomBytes(PING_TAG_BYTES);
      s.ws.ping(s.pingTag);
    }
  }, config.pingMs);
  const sweeper = setInterval(() => {
    revoked.sweep();
    revokeBudget.sweep();
    upgradeBudget.sweep();
  }, SWEEP_MS);
  const statsTimer = setInterval(() => log('stats', { sockets: hub.socketCount, links: hub.linkCount, ...counters }), 60_000);
  statsTimer.unref();

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, config.host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  // Once listening, an error the server itself raises (running out of file handles on accept, say) costs that one connection.
  server.on('error', (err: NodeJS.ErrnoException) => log('server-error', { code: err.code ?? 'error' }));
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
      const open = [...sessions.values()];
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
