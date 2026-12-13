import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import WebSocket from 'ws';
import { Histogram } from './histogram.ts';
import type { FromWorker, PairSpec, ToWorker, WorkerConfig, WorkerStats } from './messages.ts';
import { FRAME_HANDSHAKE_ONE, FRAME_HANDSHAKE_TWO, FRAME_TRANSPORT, buildFrame, readFrame } from './protocol.ts';

const TICK_MS = 5;
const STATS_MS = 1000;
const HANDSHAKE_ONE_BYTES = 57;
const HANDSHAKE_TWO_BYTES = 105;
const MAX_CATCH_UP_FRAMES = 4;
const SEND_BUFFER_LIMIT = 1024 * 1024;
const RETRY_FLOOR_MS = 500;
const RETRY_CEILING_MS = 30_000;
const CHURN_DOWN_MS = [200, 2000] as const;
const OPEN_TIMEOUT_MS = 20_000;
const LAG_RESOLUTION_MS = 10;

interface Side {
  role: 'host' | 'remote';
  ws: WebSocket | null;
  open: boolean;
  sawSession: boolean;
  nextSeq: number;
  expectSeq: number;
  dueAt: number;
  periodMs: number;
  bytes: number;
}

interface Pair {
  spec: PairSpec;
  host: Side;
  remote: Side;
  live: boolean;
  epoch: number;
  attempt: number;
  retryTimer?: NodeJS.Timeout;
  handshakeSentAt: number;
}

let cfg: WorkerConfig;
let measuring = false;
let stopping = false;
const tokens = new Map<string, string>();
const pairs: Pair[] = [];

const delta = () => ({
  sent: 0, received: 0, lost: 0, outOfOrder: 0, handshakes: 0, socketErrors: 0, busy: 0,
  refreshesSent: 0, refreshesAccepted: 0, churned: 0, skippedBehind: 0,
  refusals: {} as Record<string, number>, closes: {} as Record<string, number>,
  hostToPhone: new Histogram(), phoneToHost: new Histogram(), handshake: new Histogram(),
});
let d = delta();

const wallMs = () => performance.now();
const bump = (map: Record<string, number>, key: string | number) => void (map[key] = (map[key] ?? 0) + 1);
const send = (m: FromWorker) => process.send!(m);

function newSide(role: 'host' | 'remote', fps: number, bytes: number): Side {
  return { role, ws: null, open: false, sawSession: false, nextSeq: 0, expectSeq: 0, dueAt: Infinity, periodMs: fps > 0 ? 1000 / fps : Infinity, bytes };
}

function resetStream(side: Side): void {
  side.nextSeq = 0;
  side.expectSeq = 0;
  side.dueAt = Infinity;
}

function startStream(side: Side): void {
  resetStream(side);
  side.dueAt = wallMs() + Math.random() * side.periodMs;
}

function detach(side: Side, graceful = false): void {
  const ws = side.ws;
  side.ws = null;
  side.open = false;
  side.sawSession = false;
  resetStream(side);
  if (ws) {
    ws.removeAllListeners('message');
    ws.on('error', () => {});
    if (graceful && ws.readyState === WebSocket.OPEN) ws.close(1000);
    else ws.terminate();
  }
}

function dropPair(pair: Pair, graceful = false): void {
  pair.live = false;
  pair.epoch += 1;
  detach(pair.host, graceful);
  detach(pair.remote, graceful);
}

function retryDelay(pair: Pair, retryAfter: number): number {
  const ceiling = Math.min(RETRY_CEILING_MS, RETRY_FLOOR_MS * 2 ** Math.min(pair.attempt, 8));
  return Math.max(retryAfter, Math.random() * ceiling);
}

function scheduleBringUp(pair: Pair, afterMs: number): void {
  clearTimeout(pair.retryTimer);
  if (stopping) return;
  pair.retryTimer = setTimeout(() => bringUp(pair), afterMs);
}

function failPair(pair: Pair, retryAfterMs = 0): void {
  dropPair(pair);
  pair.attempt += 1;
  scheduleBringUp(pair, retryDelay(pair, retryAfterMs));
}

function connect(pair: Pair, side: Side): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = new URL(`${cfg.base}/link`);
    url.searchParams.set('host', pair.spec.hostId);
    url.searchParams.set('link', pair.spec.linkId);
    url.searchParams.set('role', side.role);
    const ws = new WebSocket(url, { headers: { authorization: `Bearer ${tokens.get(pair.spec.linkId)}` }, perMessageDeflate: false, handshakeTimeout: OPEN_TIMEOUT_MS });
    side.ws = ws;
    let settled = false;
    let refused = false;
    ws.on('open', () => {
      side.open = true;
      settled = true;
      resolve();
    });
    ws.on('unexpected-response', (_req, res) => {
      const retryAfter = Number(res.headers['retry-after']) * 1000 || 0;
      refused = true;
      bump(d.refusals, res.statusCode ?? 0);
      res.resume();
      ws.terminate();
      if (!settled) {
        settled = true;
        reject(Object.assign(new Error('refused'), { retryAfter }));
      }
    });
    ws.on('error', () => {
      if (side.ws === ws && !refused) d.socketErrors += 1;
      if (!settled) {
        settled = true;
        reject(new Error('socket error'));
      }
    });
    ws.on('close', (code) => {
      if (!settled) {
        settled = true;
        return reject(new Error('closed before open'));
      }
      if (side.ws !== ws || refused) return;
      const wasLive = side.open;
      side.open = false;
      if (wasLive && !stopping) {
        bump(d.closes, code);
        failPair(pair);
      }
    });
    ws.on('message', (data, isBinary) => onMessage(pair, side, data as Buffer, isBinary));
  });
}

function onMessage(pair: Pair, side: Side, data: Buffer, isBinary: boolean): void {
  if (!isBinary) {
    const msg = JSON.parse(data.toString()) as { type: string };
    if (msg.type === 'busy') d.busy += 1;
    if (msg.type === 'session') {
      if (side.sawSession) d.refreshesAccepted += 1;
      side.sawSession = true;
    }
    return;
  }
  const frame = readFrame(data);
  if (!frame) return;
  const now = wallMs();
  if (frame.type === FRAME_HANDSHAKE_ONE && side.role === 'host') {
    side.ws!.send(buildFrame(FRAME_HANDSHAKE_TWO, 0, HANDSHAKE_TWO_BYTES, frame.sentAt));
    startStream(side);
    return;
  }
  if (frame.type === FRAME_HANDSHAKE_TWO && side.role === 'remote') {
    d.handshakes += 1;
    if (measuring) d.handshake.record(now - frame.sentAt);
    startStream(side);
    pair.live = true;
    pair.attempt = 0;
    return;
  }
  if (frame.type !== FRAME_TRANSPORT) return;
  d.received += 1;
  if (frame.seq > side.expectSeq) d.lost += frame.seq - side.expectSeq;
  else if (frame.seq < side.expectSeq) d.outOfOrder += 1;
  side.expectSeq = Math.max(side.expectSeq, frame.seq + 1);
  if (measuring) (side.role === 'remote' ? d.hostToPhone : d.phoneToHost).record(now - frame.sentAt);
}

async function bringUp(pair: Pair): Promise<void> {
  if (stopping) return;
  const epoch = pair.epoch;
  try {
    await connect(pair, pair.host);
    if (epoch !== pair.epoch) return;
    await connect(pair, pair.remote);
    if (epoch !== pair.epoch) return;
    pair.handshakeSentAt = wallMs();
    pair.remote.ws!.send(buildFrame(FRAME_HANDSHAKE_ONE, 0, HANDSHAKE_ONE_BYTES, pair.handshakeSentAt));
  } catch (err) {
    if (epoch === pair.epoch) failPair(pair, (err as { retryAfter?: number }).retryAfter ?? 0);
  }
}

function pump(): void {
  const now = wallMs();
  for (const pair of pairs) {
    for (const side of [pair.host, pair.remote]) {
      if (side.dueAt > now || !side.open) continue;
      if (side.ws!.bufferedAmount > SEND_BUFFER_LIMIT) {
        d.skippedBehind += 1;
        side.dueAt = now + side.periodMs;
        continue;
      }
      let n = 0;
      while (side.dueAt <= now && n < MAX_CATCH_UP_FRAMES) {
        side.ws!.send(buildFrame(FRAME_TRANSPORT, side.nextSeq, side.bytes, wallMs()));
        side.nextSeq += 1;
        side.dueAt += side.periodMs;
        d.sent += 1;
        n += 1;
      }
      if (side.dueAt <= now) side.dueAt = now + side.periodMs;
    }
  }
}

let churnCarry = 0;
function churn(): void {
  churnCarry += (pairs.length * cfg.churnPctPerMin) / 100 / 60;
  while (churnCarry >= 1) {
    churnCarry -= 1;
    const live = pairs.filter((p) => p.live);
    if (live.length === 0) return;
    const pair = live[Math.floor(Math.random() * live.length)];
    dropPair(pair, true);
    d.churned += 1;
    scheduleBringUp(pair, CHURN_DOWN_MS[0] + Math.random() * (CHURN_DOWN_MS[1] - CHURN_DOWN_MS[0]));
  }
}

function refreshAll(spreadMs: number): void {
  for (const pair of pairs) {
    for (const side of [pair.host, pair.remote]) {
      setTimeout(() => {
        if (!side.open || stopping) return;
        side.ws!.send(JSON.stringify({ type: 'refresh', token: tokens.get(pair.spec.linkId) }));
        d.refreshesSent += 1;
      }, Math.random() * spreadMs);
    }
  }
}

const lag = monitorEventLoopDelay({ resolution: LAG_RESOLUTION_MS });
let lastCpu = process.cpuUsage();

function report(): void {
  let openSockets = 0;
  let livePairs = 0;
  for (const p of pairs) {
    openSockets += Number(p.host.open) + Number(p.remote.open);
    livePairs += Number(p.live);
  }
  const cpu = process.cpuUsage(lastCpu);
  lastCpu = process.cpuUsage();
  const stats: WorkerStats = {
    type: 'stats', openSockets, livePairs,
    sent: d.sent, received: d.received, lost: d.lost, outOfOrder: d.outOfOrder, handshakes: d.handshakes,
    refusals: d.refusals, closes: d.closes, socketErrors: d.socketErrors, busy: d.busy,
    refreshesSent: d.refreshesSent, refreshesAccepted: d.refreshesAccepted, churned: d.churned, skippedBehind: d.skippedBehind,
    lagP99Ms: Math.max(0, lag.percentile(99) / 1e6 - LAG_RESOLUTION_MS), cpuMs: (cpu.user + cpu.system) / 1000,
    hostToPhone: d.hostToPhone.snapshot(), phoneToHost: d.phoneToHost.snapshot(), handshake: d.handshake.snapshot(),
  };
  lag.reset();
  d = delta();
  send(stats);
}

function start(config: WorkerConfig): void {
  cfg = config;
  for (const [l, t] of Object.entries(config.tokens)) tokens.set(l, t);
  lag.enable();
  for (const spec of config.pairs) {
    pairs.push({
      spec, live: false, epoch: 0, attempt: 0, handshakeSentAt: 0,
      host: newSide('host', config.hostFps, config.hostBytes),
      remote: newSide('remote', config.remoteFps, config.remoteBytes),
    });
  }
  setInterval(pump, TICK_MS);
  setInterval(report, STATS_MS);
  if (config.churnPctPerMin > 0) setInterval(churn, 1000);
  const gap = 1000 / config.rampPerSec;
  pairs.forEach((pair, i) => setTimeout(() => void bringUp(pair), i * gap));
  send({ type: 'ready' });
}

function stop(): void {
  stopping = true;
  for (const pair of pairs) {
    clearTimeout(pair.retryTimer);
    for (const side of [pair.host, pair.remote]) side.ws?.close(1000);
  }
  report();
  setTimeout(() => {
    send({ type: 'stopped' });
    process.exit(0);
  }, 500);
}

process.on('message', (m: ToWorker) => {
  if (m.type === 'start') start(m.config);
  else if (m.type === 'measure') measuring = m.on;
  else if (m.type === 'tokens') {
    for (const [l, t] of Object.entries(m.tokens)) tokens.set(l, t);
    refreshAll(m.spreadMs);
  } else if (m.type === 'stop') stop();
});
process.on('disconnect', () => process.exit(0));
