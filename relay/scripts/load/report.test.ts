// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseLoadArgs } from './args.ts';
import { formatRow, renderSummary, summarizeMemory, type SampleRow, type Summary } from './report.ts';

const sample: SampleRow = {
  atS: 10, openSockets: 4, livePairs: 2, sentPerSec: 20, receivedPerSec: 20,
  p50: 1, p95: 1, p99: 1, max: 1, errors: 0, workerLagP99Ms: 0, workerCpuPct: 4,
  rssMiB: null, heapUsedMiB: null, heapAfterGcMiB: null, relayCpuPct: null, relayLagP99Ms: null, relaySockets: null,
};

describe('load reports without relay diagnostics', () => {
  it('leaves relay readings blank and keeps real zeroes from the load worker', () => {
    expect(formatRow(sample).trim().split(/\s+/).slice(-6)).toEqual(['-', '-', '-', '-', '-', '0.0']);
    expect(summarizeMemory([sample])).toBeNull();
    expect(summarizeMemory([])).toBeNull();
  });

  it('ignores missing readings and does not infer growth from one RSS measurement', () => {
    expect(summarizeMemory([sample, { ...sample, atS: 20, rssMiB: 73 }])).toMatchObject({
      rssMinMiB: 73, rssMedianMiB: 73, rssMaxMiB: 73, rssSlopeMiBPerHour: null, heapSlopeMiBPerHour: null, samples: 1,
    });
  });

  it('preserves a real flat reading and a measured growth rate', () => {
    const points = [1, 2, 3].map((hour) => ({ ...sample, atS: hour * 3600, rssMiB: 90, heapUsedMiB: 12 + hour }));
    const summary = summarizeMemory(points);
    expect(summary).toMatchObject({ rssSlopeMiBPerHour: 0, samples: 3 });
    expect(summary?.heapSlopeMiBPerHour).toBeCloseTo(1);
  });
});

describe('the Markdown summary', () => {
  const latency = { count: 1, p50: 1, p95: 1, p99: 1, max: 1 };
  const report: Summary = {
    args: parseLoadArgs(['--pairs', '2']), setup: {}, ramp: { seconds: 1, complete: true, socketsOpen: 4, refusals: {} },
    steadySeconds: 10, latency: { hostToPhone: latency, phoneToHost: latency, handshake: latency },
    totals: {}, closes: {}, refusals: {}, relayLog: {}, memory: null, peaks: {}, relayExitCode: null,
  };

  it('reports unavailable measurements when health contains just status', () => {
    const text = renderSummary(report);
    expect(text).toContain('Relay memory measurements unavailable.');
    expect(text).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('keeps the first and last quarter comparison when local GC readings exist', () => {
    const memory = summarizeMemory([1, 2, 3, 4].map((i) => ({ ...sample, atS: i * 10, rssMiB: 70, heapAfterGcMiB: i })));
    expect(renderSummary({ ...report, memory })).toContain('first quarter 1.0, last quarter 4.0');
  });
});
