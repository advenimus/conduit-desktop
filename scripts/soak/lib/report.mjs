// Turns a soak's raw records into summary.json and summary.md: memory and CPU per process role with
// the trend after warm-up, open files and handles, every task's runs, failures and latency, the
// app's own events, error lines in its log, and any sleep or screen lock seen.

const MB = 1024;
// Above these the run flags a likely leak (resident memory per hour, open files per hour), measured
// after warm-up and only when the run is long enough for a trend to mean something.
const LEAK_MB_PER_H = 30;
const LEAK_FDS_PER_H = 30;
const MIN_TREND_S = 900;

function slopePerHour(points) {
  if (points.length < 3) return null;
  const n = points.length;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  const num = points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0);
  const den = points.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  return den === 0 ? null : (num / den) * 3600;
}

const round = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? null : Math.round(v * 10 ** d) / 10 ** d);

function pct(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

/** Renderer pid -> what it shows ("main window", "session host", "web session"), from the app's own metrics. */
function rendererNames(appMetrics) {
  const names = new Map();
  for (const line of appMetrics) {
    for (const c of line.contents ?? []) {
      const set = names.get(c.pid) ?? new Set();
      set.add(c.role);
      names.set(c.pid, set);
    }
  }
  return (pid) => (names.has(pid) ? `renderer (${[...names.get(pid)].sort().join(', ')})` : 'renderer (other)');
}

function series(samples, warmupS, valueOf) {
  const points = [];
  for (const s of samples) {
    const y = valueOf(s);
    if (y !== null && y !== undefined) points.push({ x: s.atS, y, warm: s.atS >= warmupS });
  }
  const warm = points.filter((p) => p.warm);
  const ys = points.map((p) => p.y);
  return {
    first: round(warm[0]?.y ?? points[0]?.y ?? null),
    last: round(points.at(-1)?.y ?? null),
    max: round(ys.length ? Math.max(...ys) : null),
    perHour: round(slopePerHour(warm.map((p) => ({ x: p.x, y: p.y })))),
  };
}

export function summarize({ meta, samples, appMetrics, results, events, logLines }) {
  const lastAt = samples.at(-1)?.atS ?? 0;
  const warmupS = Math.min(300, Math.floor(lastAt / 4));
  const nameRenderer = rendererNames(appMetrics);
  const label = (p) => (p.role === 'renderer' ? nameRenderer(p.pid) : p.role);
  const roles = [...new Set(samples.flatMap((s) => s.procs.map(label)))].sort();

  const memory = roles.map((role) => ({
    role,
    rssMb: series(samples, warmupS, (s) => {
      const of = s.procs.filter((p) => label(p) === role);
      return of.length ? of.reduce((t, p) => t + p.rssKb, 0) / MB : null;
    }),
    cpu: (() => {
      const vals = samples.map((s) => s.procs.filter((p) => label(p) === role && p.cpuPct !== null).reduce((t, p) => t + p.cpuPct, 0)).filter((v, i) => i > 0);
      return { avg: round(vals.reduce((a, b) => a + b, 0) / (vals.length || 1)), max: round(vals.length ? Math.max(...vals) : null) };
    })(),
    processes: Math.max(...samples.map((s) => s.procs.filter((p) => label(p) === role).length)),
  }));
  const total = series(samples, warmupS, (s) => s.procs.reduce((t, p) => t + p.rssKb, 0) / MB);
  const mainFds = series(samples, warmupS, (s) => s.procs.find((p) => p.role === 'main')?.fds ?? null);
  const allFds = series(samples, warmupS, (s) => s.procs.reduce((t, p) => t + (p.fds ?? 0), 0));
  const appSide = {
    heapUsedMb: series(appMetrics.map((m) => ({ atS: m.uptimeS, ...m })), warmupS, (m) => m.main.heapUsedKb / MB),
    handles: series(appMetrics.map((m) => ({ atS: m.uptimeS, ...m })), warmupS, (m) => m.main.handles),
    fds: series(appMetrics.map((m) => ({ atS: m.uptimeS, ...m })), warmupS, (m) => m.main.fds),
    webContents: series(appMetrics.map((m) => ({ atS: m.uptimeS, ...m })), warmupS, (m) => m.contents.length),
  };

  const taskNames = [...new Set(results.map((r) => r.task))];
  const tasks = taskNames.map((task) => {
    const of = results.filter((r) => r.task === task);
    const ms = of.map((r) => r.ms);
    return { task, runs: of.length, failed: of.filter((r) => !r.ok).length, p50ms: pct(ms, 50), p95ms: pct(ms, 95), maxMs: Math.max(...ms) };
  });
  const failures = results.filter((r) => !r.ok);

  const errorCounts = new Map();
  for (const line of logLines) {
    const key = line.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<t>').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '<id>').replace(/\d+/g, 'N').slice(0, 160);
    errorCounts.set(key, (errorCounts.get(key) ?? 0) + 1);
  }
  const logErrors = [...errorCounts.entries()].sort((a, b) => b[1] - a[1]).map(([line, count]) => ({ count, line }));

  const sleeps = samples.filter((s) => s.sleptS >= 20).map((s) => ({ atS: s.atS, wallS: s.wallS, sleptS: s.sleptS }));
  const lockChanges = samples.filter((s, i) => i > 0 && s.locked !== samples[i - 1].locked).map((s) => ({ wallS: s.wallS, locked: s.locked }));
  const trendReadable = lastAt - warmupS >= MIN_TREND_S;
  const flags = [];
  if (samples.some((s) => !s.appAlive)) flags.push('the app was not running at some sample');
  if (results.length === 0) flags.push('no task ran, so nothing was checked');
  if (failures.length > 0) flags.push(`${failures.length} task runs failed`);
  if (events.some((e) => ['render-process-gone', 'child-process-gone', 'unresponsive'].includes(e.what))) flags.push('a process of the app died or hung (see events)');
  if (trendReadable && total.perHour !== null && total.perHour > LEAK_MB_PER_H) flags.push(`total memory grows ${total.perHour} MB/h after warm-up`);
  if (trendReadable && mainFds.perHour !== null && mainFds.perHour > LEAK_FDS_PER_H) flags.push(`the main process's open files grow ${mainFds.perHour}/h`);

  const owner = meta.owner ? ownerCheck({ sleeps, lockChanges, events, tasks, results }) : null;
  return { meta: { ...meta, samples: samples.length, warmupS, trendReadable }, owner, memory, total, mainFds, allFds, appSide, tasks, failures, events, logErrors, sleeps, lockChanges, flags };
}

/**
 * For a run where a person locked the screen and slept the Mac: both were seen (by the samples or by
 * the app's own power events), and every task worked again after the last of them.
 */
function ownerCheck({ sleeps, lockChanges, events, tasks, results }) {
  const sawLock = lockChanges.some((l) => l.locked) || events.some((e) => e.what === 'power lock-screen');
  const sawSleep = sleeps.length > 0 || events.some((e) => e.what === 'power suspend');
  const lastOf = (task) => results.filter((r) => r.task === task).at(-1);
  const notBack = tasks.map((t) => t.task).filter((task) => !lastOf(task)?.ok);
  const problems = [];
  if (!sawLock) problems.push('no screen lock was seen');
  if (!sawSleep) problems.push('no sleep was seen');
  if (notBack.length) problems.push(`not working at the end: ${notBack.join(', ')}`);
  return { pass: problems.length === 0, sawLock, sawSleep, problems };
}

const row = (cells) => `| ${cells.map((c) => (c === null || c === undefined ? '-' : String(c))).join(' | ')} |`;

export function toMarkdown(sum) {
  const m = sum.meta;
  const out = [];
  out.push(`# Soak ${m.label}`, '');
  out.push(`- App: ${m.appPath} (${m.signing})`);
  out.push(`- Ran ${m.minutes} min with the window closed from ${m.closedAt} to ${m.endedAt}; ${m.samples} samples, warm-up ${m.warmupS} s${m.trendReadable ? '' : ' (too short for a trend)'}`);
  out.push(`- Sessions: ${m.sessions.join(', ')}`);
  if (m.reclosed) out.push(`- The window was opened from outside the run ${m.reclosed} times (Dock icon or tray) and closed again by the run`);
  if (m.reopened) out.push(`- Window opened again at the end: ${JSON.stringify(m.reopened)}`);
  out.push(`- Flags: ${sum.flags.length ? sum.flags.join('; ') : 'none'}`, '');
  if (sum.owner) out.push(`**Screen lock and sleep check: ${sum.owner.pass ? 'PASS' : 'FAIL'}**${sum.owner.problems.length ? ` (${sum.owner.problems.join('; ')})` : ''}. Failures right after waking count only if the task never worked again.`, '');
  out.push('## Memory (resident, MB) and CPU (% of one core) per process role', '');
  out.push(row(['Role', 'Processes', 'After warm-up', 'End', 'Max', 'Trend MB/h', 'CPU avg', 'CPU max']));
  out.push(row(['---', '---:', '---:', '---:', '---:', '---:', '---:', '---:']));
  for (const r of sum.memory) out.push(row([r.role, r.processes, r.rssMb.first, r.rssMb.last, r.rssMb.max, r.rssMb.perHour, r.cpu.avg, r.cpu.max]));
  out.push(row(['**total**', '', sum.total.first, sum.total.last, sum.total.max, sum.total.perHour, '', '']), '');
  out.push('## Handles', '');
  out.push(row(['Measure', 'After warm-up', 'End', 'Max', 'Trend /h']));
  out.push(row(['---', '---:', '---:', '---:', '---:']));
  out.push(row(['open files, main process (lsof)', sum.mainFds.first, sum.mainFds.last, sum.mainFds.max, sum.mainFds.perHour]));
  out.push(row(['open files, all processes (lsof)', sum.allFds.first, sum.allFds.last, sum.allFds.max, sum.allFds.perHour]));
  for (const [name, s] of Object.entries(sum.appSide)) out.push(row([`main process ${name} (in app)`, s.first, s.last, s.max, s.perHour]));
  out.push('', '## Agent work', '');
  out.push(row(['Task', 'Runs', 'Failed', 'p50 ms', 'p95 ms', 'Max ms']));
  out.push(row(['---', '---:', '---:', '---:', '---:', '---:']));
  for (const t of sum.tasks) out.push(row([t.task, t.runs, t.failed, t.p50ms, t.p95ms, t.maxMs]));
  if (sum.failures.length) {
    out.push('', '### Failures', '');
    for (const f of sum.failures) out.push(`- ${f.atS} s, ${f.task}: ${f.detail}`);
  }
  out.push('', '## App events', '');
  const shown = sum.events.filter((e) => !e.what.startsWith('tray'));
  out.push(shown.length ? shown.map((e) => `- ${e.at} ${e.what}${e.detail ? ` ${e.detail}` : ''}`).join('\n') : '- none');
  out.push('', '## Error lines in the app log (by kind)', '');
  out.push(sum.logErrors.length ? sum.logErrors.slice(0, 20).map((e) => `- ${e.count} x ${e.line}`).join('\n') : '- none');
  out.push('', '## Sleep and screen lock', '');
  out.push(`- Sleep gaps: ${sum.sleeps.length ? sum.sleeps.map((s) => `${s.sleptS} s at ${s.wallS} s`).join(', ') : 'none'}`);
  out.push(`- Screen lock changes: ${sum.lockChanges.length ? sum.lockChanges.map((l) => `${l.locked ? 'locked' : 'unlocked'} at ${l.wallS} s`).join(', ') : 'none'}`);
  return `${out.join('\n')}\n`;
}
