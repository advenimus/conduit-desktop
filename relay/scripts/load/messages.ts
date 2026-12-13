import type { HistogramSnapshot } from './histogram.ts';

export interface PairSpec {
  index: number;
  userId: string;
  hostId: string;
  linkId: string;
}

export interface WorkerConfig {
  base: string;
  pairs: PairSpec[];
  tokens: Record<string, string>;
  rampPerSec: number;
  hostFps: number;
  hostBytes: number;
  remoteFps: number;
  remoteBytes: number;
  churnPctPerMin: number;
}

export type ToWorker =
  | { type: 'start'; config: WorkerConfig }
  | { type: 'measure'; on: boolean }
  | { type: 'tokens'; tokens: Record<string, string>; spreadMs: number }
  | { type: 'stop' };

/** What one worker saw in the last second. Counters are deltas; `open` is a level. */
export interface WorkerStats {
  type: 'stats';
  openSockets: number;
  livePairs: number;
  sent: number;
  received: number;
  lost: number;
  outOfOrder: number;
  handshakes: number;
  refusals: Record<string, number>;
  closes: Record<string, number>;
  socketErrors: number;
  busy: number;
  refreshesSent: number;
  refreshesAccepted: number;
  churned: number;
  skippedBehind: number;
  lagP99Ms: number;
  cpuMs: number;
  hostToPhone: HistogramSnapshot;
  phoneToHost: HistogramSnapshot;
  handshake: HistogramSnapshot;
}

export type FromWorker = WorkerStats | { type: 'ready' } | { type: 'stopped' };
