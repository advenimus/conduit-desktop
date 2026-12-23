const FLOOR_MS = 0.01;
const CEILING_MS = 10 * 60 * 1000;
const GROWTH = 1.04;
const LOG_GROWTH = Math.log(GROWTH);
const TOP = Math.ceil(Math.log(CEILING_MS / FLOOR_MS) / LOG_GROWTH);

export interface HistogramSnapshot {
  count: number;
  max: number;
  buckets: Record<number, number>;
}

/** Latency in milliseconds in log-spaced buckets: percentiles are within about 4 percent, memory is flat. */
export class Histogram {
  private buckets = new Map<number, number>();
  count = 0;
  max = 0;

  record(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    const index = Math.min(TOP, Math.max(0, Math.ceil(Math.log(Math.max(ms, FLOOR_MS) / FLOOR_MS) / LOG_GROWTH)));
    this.buckets.set(index, (this.buckets.get(index) ?? 0) + 1);
    this.count += 1;
    if (ms > this.max) this.max = ms;
  }

  percentile(p: number): number {
    if (this.count === 0) return 0;
    const target = Math.max(1, Math.ceil((p / 100) * this.count));
    let seen = 0;
    for (const index of [...this.buckets.keys()].sort((a, b) => a - b)) {
      seen += this.buckets.get(index)!;
      if (seen >= target) return Math.min(FLOOR_MS * GROWTH ** index, this.max);
    }
    return this.max;
  }

  snapshot(): HistogramSnapshot {
    return { count: this.count, max: this.max, buckets: Object.fromEntries(this.buckets) };
  }

  merge(other: HistogramSnapshot): void {
    for (const [index, n] of Object.entries(other.buckets)) {
      this.buckets.set(Number(index), (this.buckets.get(Number(index)) ?? 0) + n);
    }
    this.count += other.count;
    if (other.max > this.max) this.max = other.max;
  }
}
