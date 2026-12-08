// Per-minute samples of the test copy's processes from outside the app: resident memory and CPU of
// every process in its tree (plus the agent helpers the soak starts), open files, screen lock state,
// and sleep gaps (the wall clock moves on during sleep, the monotonic clock does not).

import { execFileSync } from 'node:child_process';
import path from 'node:path';

function cpuSeconds(text) {
  const parts = text.split(':').map(Number);
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function psTable() {
  const out = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss=,time=,command='], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return out.split('\n').filter(Boolean).map((line) => {
    const [pid, ppid, rss, time, ...rest] = line.trim().split(/\s+/);
    return { pid: Number(pid), ppid: Number(ppid), rssKb: Number(rss), cpuS: cpuSeconds(time), command: rest.join(' ') };
  });
}

/** A short name for what a process is, from its command line. */
export function roleOf(proc, appPid) {
  const c = proc.command;
  if (proc.pid === appPid) return 'main';
  if (c.includes('--type=renderer')) return 'renderer';
  if (c.includes('--type=gpu-process')) return 'gpu';
  const utility = /--utility-sub-type=([\w.]+)/.exec(c);
  if (utility) return utility[1].includes('network') ? 'network' : `utility ${utility[1].split('.')[0]}`;
  if (c.includes('agent-helper/conduit-mcp') || path.basename(c.split(' ')[0]) === 'conduit-mcp') return 'agent helper';
  if (/provider-stand-ins|stand-in|fake-claude|terminal\.mjs/.test(c)) return 'stand-in';
  if (/^(-?\/bin\/)?-?(zsh|bash|sh)\b/.test(c)) return 'shell';
  return path.basename(c.split(' ')[0]) || 'other';
}

function descendants(table, rootPids) {
  const keep = new Set(rootPids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of table) {
      if (!keep.has(p.pid) && keep.has(p.ppid)) {
        keep.add(p.pid);
        grew = true;
      }
    }
  }
  return table.filter((p) => keep.has(p.pid));
}

function openFiles(pids) {
  const counts = new Map(pids.map((p) => [p, 0]));
  if (pids.length === 0) return counts;
  let out = '';
  try {
    out = execFileSync('lsof', ['-nP', '-a', '-p', pids.join(','), '-Ff'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (err) {
    out = err.stdout ?? '';
  }
  let current = null;
  for (const line of out.split('\n')) {
    if (line.startsWith('p')) current = Number(line.slice(1));
    else if (line.startsWith('f') && counts.has(current)) counts.set(current, counts.get(current) + 1);
  }
  return counts;
}

/** True while the login window covers the session (screen locked). */
export function screenLocked() {
  try {
    const out = execFileSync('ioreg', ['-n', 'Root', '-d1', '-a'], { encoding: 'utf8' });
    return /<key>CGSSessionScreenIsLocked<\/key>\s*<true\/>/.test(out);
  } catch {
    return null;
  }
}

export function createSampler({ appPid, extraPids = () => [] }) {
  let last = null;
  const startWall = Date.now();
  const startMono = performance.now();

  return function sample() {
    const wall = Date.now();
    const mono = performance.now();
    const table = psTable();
    const tree = descendants(table, [appPid, ...extraPids()]);
    const fds = openFiles(tree.map((p) => p.pid));
    const sleptS = last ? Math.max(0, Math.round(((wall - last.wall) - (mono - last.mono)) / 1000)) : 0;
    const procs = tree.map((p) => {
      const before = last?.cpu.get(p.pid);
      const spanS = last ? (mono - last.mono) / 1000 : 0;
      const cpuPct = before !== undefined && spanS > 0 ? Math.round(((p.cpuS - before) / spanS) * 1000) / 10 : null;
      return { pid: p.pid, role: roleOf(p, appPid), rssKb: p.rssKb, cpuPct, fds: fds.get(p.pid) ?? null };
    });
    last = { wall, mono, cpu: new Map(tree.map((p) => [p.pid, p.cpuS])) };
    return {
      wall,
      atS: Math.round((mono - startMono) / 1000),
      wallS: Math.round((wall - startWall) / 1000),
      sleptS,
      locked: screenLocked(),
      appAlive: tree.some((p) => p.pid === appPid),
      procs,
    };
  };
}
