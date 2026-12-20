import type { LoadArgs } from './args.ts';
import { median, slopePerHour, type Point } from './series.ts';

const MIB = 1024 * 1024;

export interface SampleRow {
  atS: number;
  openSockets: number;
  livePairs: number;
  sentPerSec: number;
  receivedPerSec: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  errors: number;
  rssMiB: number | null;
  heapUsedMiB: number | null;
  heapAfterGcMiB: number | null;
  relayCpuPct: number | null;
  relayLagP99Ms: number | null;
  workerLagP99Ms: number;
  workerCpuPct: number;
  relaySockets: number | null;
}

export const HEADER = 'time    sockets  pairs   sent/s   recv/s   p50ms   p95ms   p99ms    maxms  errs   rssMiB  heapMiB  gcHeapMiB  relayCPU%  relayLag99  loadLag99';

export function formatRow(r: SampleRow): string {
  const f = (n: number | null, w: number, digits = 0) => (n === null ? '-' : n.toFixed(digits)).padStart(w);
  return [
    `${f(r.atS, 6)}s`, f(r.openSockets, 8), f(r.livePairs, 6), f(r.sentPerSec, 8), f(r.receivedPerSec, 8),
    f(r.p50, 7, 1), f(r.p95, 7, 1), f(r.p99, 7, 1), f(r.max, 8, 1), f(r.errors, 5),
    f(r.rssMiB, 8, 1), f(r.heapUsedMiB, 8, 1), f(r.heapAfterGcMiB, 10, 1),
    f(r.relayCpuPct, 10, 1), f(r.relayLagP99Ms, 11, 1), f(r.workerLagP99Ms, 10, 1),
  ].join(' ');
}

export interface MemorySummary {
  rssStartMiB: number;
  rssEndMiB: number;
  rssMinMiB: number;
  rssMedianMiB: number;
  rssMaxMiB: number;
  rssSlopeMiBPerHour: number | null;
  heapSlopeMiBPerHour: number | null;
  gcHeapSlopeMiBPerHour: number | null;
  gcHeapFirstQuarterMiB: number | null;
  gcHeapLastQuarterMiB: number | null;
  rssFirstQuarterMedianMiB: number;
  rssLastQuarterMedianMiB: number;
  samples: number;
}

const WARMUP_SHARE = 0.1;

export function summarizeMemory(rows: SampleRow[]): MemorySummary | null {
  const warm = rows.slice(Math.floor(rows.length * WARMUP_SHARE));
  const pts = (pick: (r: SampleRow) => number | null): Point[] =>
    warm.flatMap((r) => {
      const v = pick(r);
      return v === null ? [] : [{ atMs: r.atS * 1000, value: v }];
    });
  const quarter = (xs: number[], last: boolean) => median(last ? xs.slice(-Math.max(1, Math.floor(xs.length / 4))) : xs.slice(0, Math.max(1, Math.floor(xs.length / 4))));
  const slope = (points: Point[]) => points.length >= 3 ? slopePerHour(points) : null;
  const rss = rows.flatMap((r) => r.rssMiB === null ? [] : [r.rssMiB]);
  if (rss.length === 0) return null;
  const gc = rows.flatMap((r) => (r.heapAfterGcMiB === null ? [] : [r.heapAfterGcMiB]));
  return {
    rssStartMiB: median(rss.slice(0, 3)),
    rssEndMiB: median(rss.slice(-3)),
    rssMinMiB: Math.min(...rss),
    rssMedianMiB: median(rss),
    rssMaxMiB: Math.max(...rss),
    rssSlopeMiBPerHour: slope(pts((r) => r.rssMiB)),
    heapSlopeMiBPerHour: slope(pts((r) => r.heapUsedMiB)),
    gcHeapSlopeMiBPerHour: slope(pts((r) => r.heapAfterGcMiB)),
    gcHeapFirstQuarterMiB: gc.length >= 4 ? quarter(gc, false) : null,
    gcHeapLastQuarterMiB: gc.length >= 4 ? quarter(gc, true) : null,
    rssFirstQuarterMedianMiB: quarter(rss, false),
    rssLastQuarterMedianMiB: quarter(rss, true),
    samples: rss.length,
  };
}

export const toMiB = (bytes: number) => bytes / MIB;

export interface Summary {
  args: Omit<LoadArgs, 'out' | 'tokenKey'>;
  setup: Record<string, string | number>;
  ramp: { seconds: number; complete: boolean; socketsOpen: number; refusals: Record<string, number> };
  steadySeconds: number;
  latency: Record<'hostToPhone' | 'phoneToHost' | 'handshake', { count: number; p50: number; p95: number; p99: number; max: number }>;
  totals: Record<string, number>;
  closes: Record<string, number>;
  refusals: Record<string, number>;
  relayLog: Record<string, number>;
  memory: MemorySummary | null;
  peaks: Record<string, number | null>;
  relayExitCode: number | null;
}

const ms = (n: number) => n.toFixed(1);

function memoryLines(m: MemorySummary | null): string[] {
  if (!m) return ['Relay memory measurements unavailable.'];
  const growth = (n: number | null) => n === null ? 'unavailable' : `${n.toFixed(2)} MiB/h`;
  const quarters = m.gcHeapFirstQuarterMiB === null || m.gcHeapLastQuarterMiB === null ? ''
    : ` (first quarter ${ms(m.gcHeapFirstQuarterMiB)}, last quarter ${ms(m.gcHeapLastQuarterMiB)})`;
  const gc = m.gcHeapSlopeMiBPerHour === null ? '' : `, heap after forced GC ${growth(m.gcHeapSlopeMiBPerHour)}${quarters}`;
  return [
    `Relay memory (MiB): RSS start ${ms(m.rssStartMiB)}, end ${ms(m.rssEndMiB)}, min ${ms(m.rssMinMiB)}, median ${ms(m.rssMedianMiB)}, max ${ms(m.rssMaxMiB)}.`,
    `RSS first quarter median ${ms(m.rssFirstQuarterMedianMiB)}, last quarter median ${ms(m.rssLastQuarterMedianMiB)}. Growth after the first 10 percent: RSS ${growth(m.rssSlopeMiBPerHour)}, heap ${growth(m.heapSlopeMiBPerHour)}${gc}.`,
  ];
}

export function renderSummary(s: Summary): string {
  const l = s.latency;
  const row = (name: string, h: Summary['latency']['hostToPhone']) => `| ${name} | ${h.count} | ${ms(h.p50)} | ${ms(h.p95)} | ${ms(h.p99)} | ${ms(h.max)} |`;
  const t = s.totals;
  const lines = [
    `Pairs ${s.args.pairs} (${s.args.pairs * 2} sockets), ${s.args.pairsPerUser} per user, host ${s.args.hostFps} fps x ${s.args.hostBytes} B, phone ${s.args.remoteFps} fps x ${s.args.remoteBytes} B, churn ${s.args.churnPctPerMin} percent a minute.`,
    `Ramp: ${s.ramp.seconds.toFixed(0)} s, ${s.ramp.complete ? 'complete' : 'INCOMPLETE'}, ${s.ramp.socketsOpen} sockets open. Steady run: ${s.steadySeconds.toFixed(0)} s.`,
    '',
    '| Latency (ms) | Frames | p50 | p95 | p99 | max |',
    '|---|---|---|---|---|---|',
    row('host to phone', l.hostToPhone),
    row('phone to host', l.phoneToHost),
    row('handshake round trip', l.handshake),
    '',
    '| Counter | Value |',
    '|---|---|',
    ...Object.entries(t).map(([k, v]) => `| ${k} | ${Number.isInteger(v) ? v : v.toFixed(1)} |`),
    '',
    `Unexpected closes by code: ${JSON.stringify(s.closes)}. Refusals by status (whole run): ${JSON.stringify(s.refusals)}.`,
    `Relay log events: ${JSON.stringify(s.relayLog)}.`,
    '',
    ...memoryLines(s.memory),
    `Peaks: ${JSON.stringify(s.peaks)}.`,
  ];
  return lines.join('\n');
}
