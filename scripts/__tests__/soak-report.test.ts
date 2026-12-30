import { describe, expect, it } from 'vitest';
import { summarize } from '../soak/lib/report.mjs';
import { roleOf } from '../soak/lib/sampler.mjs';

const APP = 100;

function sample(atS: number, mainMb: number, rendererMb: number, mainFds = 80) {
  return {
    atS,
    wallS: atS,
    sleptS: 0,
    locked: false,
    appAlive: true,
    procs: [
      { pid: APP, role: 'main', rssKb: mainMb * 1024, cpuPct: 1, fds: mainFds },
      { pid: 200, role: 'renderer', rssKb: rendererMb * 1024, cpuPct: 2, fds: 30 },
    ],
  };
}

function run(samples: ReturnType<typeof sample>[], extra: Record<string, unknown> = {}) {
  return summarize({
    meta: { label: 't', minutes: 60, appPath: '/x', sessions: [] },
    samples,
    appMetrics: [{ uptimeS: 0, contents: [{ pid: 200, role: 'session host' }], main: { heapUsedKb: 1, handles: 2, fds: 80 } }],
    results: [{ atS: 1, task: 'web read', ok: true, ms: 5, detail: '' }],
    events: [],
    logLines: [],
    ...extra,
  });
}

const hour = Array.from({ length: 61 }, (_, i) => i * 60);

describe('soak report', () => {
  it('reads steady memory as no trend and raises no flag', () => {
    const sum = run(hour.map((t) => sample(t, 300, 150)));
    expect(sum.total.perHour).toBe(0);
    expect(sum.flags).toEqual([]);
  });

  it('flags a run in which no task ran', () => {
    const sum = run(hour.map((t) => sample(t, 300, 150)), { results: [] });
    expect(sum.flags).toContain('no task ran, so nothing was checked');
  });

  it('flags total memory that keeps growing after warm-up', () => {
    const sum = run(hour.map((t) => sample(t, 300 + t / 60, 150 + t / 60)));
    expect(sum.total.perHour).toBeCloseTo(120, 0);
    expect(sum.flags.some((f: string) => f.includes('total memory grows'))).toBe(true);
  });

  it('flags open files of the main process that keep growing', () => {
    const sum = run(hour.map((t) => sample(t, 300, 150, 80 + t / 60)));
    expect(sum.flags.some((f: string) => f.includes('open files grow'))).toBe(true);
  });

  it('names a renderer by what the app shows in it', () => {
    const sum = run(hour.map((t) => sample(t, 300, 150)));
    expect(sum.memory.map((m: { role: string }) => m.role)).toContain('renderer (session host)');
  });

  it('does not read a trend into a run too short for one', () => {
    const sum = run(Array.from({ length: 6 }, (_, i) => sample(i * 60, 300 + i * 50, 150)));
    expect(sum.meta.trendReadable).toBe(false);
    expect(sum.flags).toEqual([]);
  });

  it('flags failed task runs and a process of the app that died', () => {
    const sum = run(hour.map((t) => sample(t, 300, 150)), {
      results: [{ atS: 5, task: 'vnc screenshot', ok: false, ms: 60000, detail: 'timed out' }],
      events: [{ at: 'x', what: 'render-process-gone', detail: '' }],
    });
    expect(sum.flags).toEqual(['1 task runs failed', 'a process of the app died or hung (see events)']);
  });
});

describe('soak screen lock and sleep check', () => {
  const ownerRun = (samples: ReturnType<typeof sample>[], results: unknown[]) => summarize({
    meta: { label: 't', minutes: 10, owner: true, appPath: '/x', sessions: [] },
    samples,
    appMetrics: [],
    results,
    events: [],
    logLines: [],
  });
  const tenMin = Array.from({ length: 11 }, (_, i) => sample(i * 60, 300, 150));

  it('passes when a lock and a sleep were seen and every task worked again after them', () => {
    tenMin[3] = { ...tenMin[3], locked: true };
    tenMin[6] = { ...tenMin[6], sleptS: 90 };
    const sum = ownerRun(tenMin, [
      { atS: 400, task: 'vnc screenshot', ok: false, ms: 60000, detail: 'timed out' },
      { atS: 430, task: 'vnc screenshot', ok: true, ms: 10, detail: '' },
    ]);
    expect(sum.owner).toEqual({ pass: true, sawLock: true, sawSleep: true, problems: [] });
  });

  it('fails when the Mac never slept or a task stayed broken', () => {
    const sum = ownerRun(Array.from({ length: 11 }, (_, i) => sample(i * 60, 300, 150)), [
      { atS: 430, task: 'web read', ok: false, ms: 60000, detail: 'timed out' },
    ]);
    expect(sum.owner.pass).toBe(false);
    expect(sum.owner.problems).toEqual(['no screen lock was seen', 'no sleep was seen', 'not working at the end: web read']);
  });
});

describe('soak process roles', () => {
  it('tells the app processes apart by their command lines', () => {
    const role = (command: string, pid = 5) => roleOf({ pid, command }, APP);
    expect(role('/x/ConduitSoak', APP)).toBe('main');
    expect(role('/x/ConduitSoak Helper (Renderer) --type=renderer --foo')).toBe('renderer');
    expect(role('/x/ConduitSoak Helper (GPU) --type=gpu-process')).toBe('gpu');
    expect(role('/x/ConduitSoak Helper --type=utility --utility-sub-type=network.mojom.NetworkService')).toBe('network');
    expect(role('/x/ConduitSoak.app/Contents/Resources/agent-helper/conduit-mcp')).toBe('agent helper');
    expect(role('/bin/zsh -il')).toBe('shell');
    expect(role('node /tmp/cs-1/provider-stand-ins-1/bin/claude')).toBe('stand-in');
  });
});
