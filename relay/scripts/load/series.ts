export interface Point {
  atMs: number;
  value: number;
}

const HOUR_MS = 3_600_000;

/** Least-squares growth of a series, in value units an hour. */
export function slopePerHour(points: Point[]): number {
  if (points.length < 3) return 0;
  const n = points.length;
  const meanX = points.reduce((s, p) => s + p.atMs, 0) / n;
  const meanY = points.reduce((s, p) => s + p.value, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.atMs - meanX) * (p.value - meanY);
    den += (p.atMs - meanX) ** 2;
  }
  return den === 0 ? 0 : (num / den) * HOUR_MS;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
