import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, appendFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeAppwrite, PROJECT } from '../src/__tests__/fake-appwrite.ts';
import { parseLoadArgs, USAGE, type LoadArgs } from './load/args.ts';
import { Histogram } from './load/histogram.ts';
import type { FromWorker, PairSpec, ToWorker, WorkerStats } from './load/messages.ts';
import { startRelayProcess } from './load/relay-process.ts';
import { attachRelay } from './load/relay-target.ts';
import { HEADER, formatRow, renderSummary, summarizeMemory, toMiB, type SampleRow, type Summary } from './load/report.ts';

const WORKER = fileURLToPath(new URL('./load/worker.ts', import.meta.url));
const REFRESH_SPREAD_MS = 30_000;
const RAMP_PROGRESS_MS = 5000;
const STOP_WAIT_MS = 10_000;
const SENT_AS_ERROR = new Set(['lost', 'outOfOrder', 'socketErrors', 'unexpectedCloses']);

let args: LoadArgs;
try {
  args = parseLoadArgs(process.argv.slice(2));
} catch (err) {
  console.error(`${(err as Error).message}\n\n${USAGE}`);
  process.exit(2);
}
if (process.argv.includes('--help')) {
  console.log(USAGE);
  process.exit(0);
}

const outDir = args.out ?? mkdtempSync(path.join(os.tmpdir(), 'relay-load-'));
mkdirSync(outDir, { recursive: true });
const log = (text: string) => console.log(text);

const fake = await new FakeAppwrite().start(args.fakeHost, args.fakePort);
const userCount = Math.ceil(args.pairs / args.pairsPerUser);
const specs: PairSpec[] = [];
const linksByUser = new Map<string, { id: string; host_id: string }[]>();
for (let i = 0; i < args.pairs; i += 1) {
  const userId = `user-${Math.floor(i / args.pairsPerUser)}`;
  const spec = { index: i, userId, hostId: randomUUID(), linkId: randomUUID() };
  specs.push(spec);
  linksByUser.set(userId, [...(linksByUser.get(userId) ?? []), { id: spec.linkId, host_id: spec.hostId }]);
}
const jwts: Record<string, string> = {};
const mintedAt = Date.now();
for (const [userId, links] of linksByUser) jwts[userId] = fake.user(userId, { links, expiresInSeconds: args.jwtSeconds });

const relayEnv: Record<string, string> = {
  APPWRITE_ENDPOINT: fake.endpoint,
  APPWRITE_PROJECT_ID: PROJECT,
  RELAY_MAX_SOCKETS: String(Math.max(4000, args.pairs * 2 + 200)),
  RELAY_MAX_SOCKETS_PER_USER: String(Math.max(40, args.pairsPerUser * 2 + 4)),
  ...args.relayEnv,
};
let relay: Awaited<ReturnType<typeof startRelayProcess>>;
try {
  relay = args.relayUrl ? await attachRelay(args.relayUrl) : await startRelayProcess(relayEnv, args.port, args.gcProbeSeconds);
} catch (err) {
  console.error((err as Error).message);
  await fake.stop();
  process.exit(1);
}
if (args.relayUrl) {
  log(`aiming at the relay at ${args.relayUrl}; no relay is started here`);
  log(`stand-in backend on ${args.fakeHost}:${fake.port}. The relay under test must use:`);
  log(`  APPWRITE_ENDPOINT=http://<address of this machine>:${fake.port}/v1  APPWRITE_PROJECT_ID=${PROJECT}`);
  log(`  RELAY_MAX_SOCKETS>=${relayEnv.RELAY_MAX_SOCKETS}  RELAY_MAX_SOCKETS_PER_USER>=${relayEnv.RELAY_MAX_SOCKETS_PER_USER}`);
  log('  relay CPU and heap are not read from a remote relay: watch docker stats for CPU, and the rss column here');
}

const workers: ChildProcess[] = [];
const latest = new Map<ChildProcess, WorkerStats>();
const shards: PairSpec[][] = Array.from({ length: args.workers }, () => []);
specs.forEach((s, i) => shards[i % args.workers].push(s));

let stopRequested = false;
let measuring = false;
const window = { stats: [] as WorkerStats[] };
const rampRefusals: Record<string, number> = {};
const allRefusals: Record<string, number> = {};
const closes: Record<string, number> = {};
const total = {
  sent: 0, received: 0, lost: 0, outOfOrder: 0, handshakes: 0, socketErrors: 0, unexpectedCloses: 0, busy: 0,
  refreshesSent: 0, refreshesAccepted: 0, churned: 0, skippedBehind: 0,
};
const hist = { hostToPhone: new Histogram(), phoneToHost: new Histogram(), handshake: new Histogram() };
const peaks = { workerLagP99Ms: 0, relayLagP99Ms: 0, relayCpuPct: 0, relayRssMiB: 0, relaySockets: 0, backendCallsActive: 0, backendCallsWaiting: 0 };

const sendTo = (w: ChildProcess, m: ToWorker) => w.connected && w.send(m);
const addTo = (into: Record<string, number>, from: Record<string, number>) => {
  for (const [k, v] of Object.entries(from)) into[k] = (into[k] ?? 0) + v;
};

function onWorker(w: ChildProcess, m: FromWorker): void {
  if (m.type !== 'stats') return;
  latest.set(w, m);
  addTo(allRefusals, m.refusals);
  if (!measuring) {
    addTo(rampRefusals, m.refusals);
    return;
  }
  window.stats.push(m);
  for (const k of Object.keys(total) as (keyof typeof total)[]) {
    if (k === 'unexpectedCloses') total[k] += Object.values(m.closes).reduce((a, b) => a + b, 0);
    else total[k] += m[k as keyof WorkerStats] as number;
  }
  addTo(closes, m.closes);
  hist.hostToPhone.merge(m.hostToPhone);
  hist.phoneToHost.merge(m.phoneToHost);
  hist.handshake.merge(m.handshake);
}

for (const [i, shard] of shards.entries()) {
  const w = fork(WORKER, [], { stdio: 'inherit' });
  w.on('message', (m: FromWorker) => onWorker(w, m));
  w.on('exit', (code) => {
    if (!stopRequested) log(`load worker ${i} exited with ${code}`);
  });
  workers.push(w);
  sendTo(w, {
    type: 'start',
    config: {
      base: relay.base, pairs: shard, jwts, rampPerSec: Math.max(0.2, args.rampPerSec / args.workers),
      hostFps: args.hostFps, hostBytes: args.hostBytes, remoteFps: args.remoteFps, remoteBytes: args.remoteBytes,
      churnPctPerMin: args.churnPctPerMin,
    },
  });
}

async function shutdown(): Promise<number | null> {
  stopRequested = true;
  for (const w of workers) sendTo(w, { type: 'stop' });
  await Promise.race([
    Promise.all(workers.map((w) => new Promise<void>((r) => (w.exitCode !== null ? r() : w.once('exit', () => r()))))),
    new Promise((r) => setTimeout(r, STOP_WAIT_MS)),
  ]);
  for (const w of workers) if (w.exitCode === null) w.kill('SIGKILL');
  const code = await relay.stop();
  await fake.stop();
  return code;
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (stopRequested) return;
    log(`${sig}: stopping early`);
    stopRequested = true;
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sum = (pick: (s: WorkerStats) => number) => [...latest.values()].reduce((a, s) => a + pick(s), 0);

log(`relay ${relay.pid === null ? 'remote' : `pid ${relay.pid}`} on port ${relay.port}; ${args.workers} load worker(s); output in ${outDir}`);
log(`node ${process.version} ${process.platform}/${process.arch}, ${os.cpus().length} cores`);

const rampStart = Date.now();
const rampLimitMs = (args.pairs / args.rampPerSec) * 3000 + 120_000;
let nextProgress = 0;
while (!stopRequested && Date.now() - rampStart < rampLimitMs) {
  const open = sum((s) => s.openSockets);
  const live = sum((s) => s.livePairs);
  if (live >= args.pairs && open >= args.pairs * 2) break;
  if (Date.now() >= nextProgress) {
    log(`ramp: ${open} of ${args.pairs * 2} sockets open, ${live} pairs live`);
    nextProgress = Date.now() + RAMP_PROGRESS_MS;
  }
  await sleep(500);
}
const rampSeconds = (Date.now() - rampStart) / 1000;
const rampOpen = sum((s) => s.openSockets);
const rampComplete = sum((s) => s.livePairs) >= args.pairs && rampOpen >= args.pairs * 2;
log(`ramp ${rampComplete ? 'done' : 'INCOMPLETE'} in ${rampSeconds.toFixed(1)} s with ${rampOpen} sockets open`);

await sleep(2000);
measuring = true;
for (const w of workers) sendTo(w, { type: 'measure', on: true });
const steadyStart = Date.now();

const refreshEveryMs = (args.jwtSeconds - args.refreshLeadSeconds) * 1000;
const refreshSpreadMs = Math.min(REFRESH_SPREAD_MS, (args.refreshLeadSeconds * 1000) / 3);
let refreshRound = 1;
let refreshTimer: NodeJS.Timeout | undefined;
const scheduleRefresh = () => {
  refreshTimer = setTimeout(() => {
    for (const userId of linksByUser.keys()) jwts[userId] = fake.jwtFor(userId, args.jwtSeconds);
    for (const w of workers) sendTo(w, { type: 'jwts', jwts, spreadMs: refreshSpreadMs });
    refreshRound += 1;
    scheduleRefresh();
  }, Math.max(0, mintedAt + refreshRound * refreshEveryMs - Date.now()));
};
scheduleRefresh();

const rows: SampleRow[] = [];
const samplesFile = path.join(outDir, 'samples.jsonl');
let lastSampleAt = Date.now();
let lastRelayCpuMs = relay.memory()?.cpuMs ?? 0;
let errorBase = 0;
log(HEADER);

async function sample(): Promise<void> {
  const nowMs = Date.now();
  const wallS = (nowMs - lastSampleAt) / 1000;
  lastSampleAt = nowMs;
  const stats = window.stats.splice(0);
  const h = new Histogram();
  let sent = 0;
  let received = 0;
  let workerLag = 0;
  let workerCpuMs = 0;
  for (const s of stats) {
    sent += s.sent;
    received += s.received;
    h.merge(s.hostToPhone);
    workerLag = Math.max(workerLag, s.lagP99Ms);
    workerCpuMs += s.cpuMs;
  }
  const mem = relay.memory();
  const health = await relay.health();
  const relayCpuPct = mem ? ((mem.cpuMs - lastRelayCpuMs) / 1000 / wallS) * 100 : 0;
  if (mem) lastRelayCpuMs = mem.cpuMs;
  const errors = [...SENT_AS_ERROR].reduce((a, k) => a + total[k as keyof typeof total], 0) + Object.values(allRefusals).reduce((a, b) => a + b, 0) - errorBase;
  const row: SampleRow = {
    atS: (nowMs - steadyStart) / 1000,
    openSockets: sum((s) => s.openSockets),
    livePairs: sum((s) => s.livePairs),
    sentPerSec: sent / wallS,
    receivedPerSec: received / wallS,
    p50: h.percentile(50), p95: h.percentile(95), p99: h.percentile(99), max: h.max,
    errors,
    rssMiB: mem ? toMiB(mem.rss) : 0,
    heapUsedMiB: mem ? toMiB(mem.heapUsed) : 0,
    heapAfterGcMiB: mem?.heapAfterGc != null ? toMiB(mem.heapAfterGc) : null,
    relayCpuPct,
    relayLagP99Ms: health?.eventLoopP99Ms ?? 0,
    workerLagP99Ms: workerLag,
    workerCpuPct: (workerCpuMs / 1000 / wallS) * 100,
    relaySockets: health?.sockets ?? 0,
  };
  rows.push(row);
  appendFileSync(samplesFile, `${JSON.stringify({ ...row, relayLog: relay.logCounts() })}\n`);
  log(formatRow(row));
  peaks.workerLagP99Ms = Math.max(peaks.workerLagP99Ms, workerLag);
  peaks.relayLagP99Ms = Math.max(peaks.relayLagP99Ms, row.relayLagP99Ms);
  peaks.relayCpuPct = Math.max(peaks.relayCpuPct, relayCpuPct);
  peaks.relayRssMiB = Math.max(peaks.relayRssMiB, row.rssMiB);
  peaks.relaySockets = Math.max(peaks.relaySockets, row.relaySockets);
  peaks.backendCallsActive = Math.max(peaks.backendCallsActive, health?.backendCallsActive ?? 0);
  peaks.backendCallsWaiting = Math.max(peaks.backendCallsWaiting, health?.backendCallsWaiting ?? 0);
}

errorBase = Object.values(allRefusals).reduce((a, b) => a + b, 0);
while (!stopRequested && Date.now() - steadyStart < args.durationMs) {
  await sleep(Math.min(args.sampleMs, Math.max(100, steadyStart + args.durationMs - Date.now())));
  await sample();
}
clearTimeout(refreshTimer);
const steadySeconds = (Date.now() - steadyStart) / 1000;
await sleep(1500);
measuring = false;
const backend = { accountCalls: fake.accountCalls, accessCalls: fake.accessCalls, peakInFlight: fake.peakInFlight, users: userCount };
const relayLog = relay.logCounts();
const relayExitCode = await shutdown();

const pct = (h: Histogram) => ({ count: h.count, p50: h.percentile(50), p95: h.percentile(95), p99: h.percentile(99), max: h.max });
const { out: _out, ...argsOut } = args;
const summary: Summary = {
  args: argsOut,
  setup: {
    node: process.version, platform: `${process.platform}/${process.arch}`, cores: os.cpus().length, loadWorkers: args.workers,
    relayPid: relay.pid ?? 'remote', relayMaxSockets: relayEnv.RELAY_MAX_SOCKETS, relayMaxSocketsPerUser: relayEnv.RELAY_MAX_SOCKETS_PER_USER,
    loadAverageAtEnd: os.loadavg().map((n) => n.toFixed(1)).join(' '),
  },
  ramp: { seconds: rampSeconds, complete: rampComplete, socketsOpen: rampOpen, refusals: rampRefusals },
  steadySeconds,
  latency: { hostToPhone: pct(hist.hostToPhone), phoneToHost: pct(hist.phoneToHost), handshake: pct(hist.handshake) },
  totals: {
    ...total,
    sentPerSecAvg: total.sent / steadySeconds,
    receivedPerSecAvg: total.received / steadySeconds,
    lostShare: total.sent > 0 ? total.lost / total.sent : 0,
  },
  closes,
  refusals: allRefusals,
  relayLog,
  backend,
  memory: summarizeMemory(rows),
  peaks,
  relayExitCode,
};
writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
const text = renderSummary(summary);
writeFileSync(path.join(outDir, 'summary.md'), `${text}\n`);
log(`\n${text}\n\nfiles: ${outDir}`);
process.exit(0);
