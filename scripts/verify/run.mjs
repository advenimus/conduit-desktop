#!/usr/bin/env node
// Live verify runner: node scripts/verify/run.mjs [all|<suite>...] [--only <scenarioId>] [--keep] [--strict] [--before <dir>] [--match | --record]
// See scripts/verify/README.md.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildForRun, buildOnce, startVite } from './lib/app.mjs';
import { scenarioContext } from './lib/context.mjs';
import { preflight } from './lib/preflight.mjs';
import { pidsMentioning } from './lib/proc.mjs';
import { createReporter } from './lib/report.mjs';
import { createRunContext, freePort, installSignalHandlers } from './lib/run-context.mjs';
import { deleteTestUsers, ensureLocalAppwrite, sweepStaleTestUsers } from './lib/backend.mjs';

const SUITES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'suites');
/** The --help text; opt-in suites are listed because `all` leaves them out. */
export function usage(suites = []) {
  const optIn = suites.filter((s) => s.optIn);
  const lines = [
    'Usage: node scripts/verify/run.mjs [all|<suite>...] [--only <scenarioId>] [--keep] [--strict] [--before <dir>] [--match | --record]',
    '',
    '  all            every suite in scripts/verify/suites except the opt-in ones (default)',
    '  <suite>        one or more suite ids, e.g. smoke, sync, mcp',
    '  --only <id>    run only the scenario with this id (repeatable)',
    '  --keep         keep the /tmp/cv-<id> device roots for inspection',
    '  --strict       a pending scenario, or a check that reports pending, fails',
    '  --before <dir> the restyle reference folder (default: CONDUIT_RESTYLE_BEFORE, else',
    '                 ~/.conduit-verify/design-before)',
    '  --match        restyle: every picture must look the same as the reference picture',
    '  --record       restyle: save this run as the reference of the areas it ran',
  ];
  if (optIn.length > 0) {
    lines.push('', 'Opt-in suites (run only when named):', ...optIn.map((s) => `  ${s.id.padEnd(14)} ${s.title}`));
  }
  return lines.join('\n');
}

export function parseArgs(argv) {
  const opts = { suites: [], only: [], keep: false, strict: false, before: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--keep') opts.keep = true;
    else if (arg === '--strict') opts.strict = true;
    else if (arg === '--match') opts.match = true;
    else if (arg === '--record') opts.record = true;
    else if (arg === '--only') {
      const id = argv[++i];
      if (!id || id.startsWith('--')) throw new Error('--only needs a scenario id');
      opts.only.push(id);
    } else if (arg === '--before') {
      const dir = argv[++i];
      if (!dir || dir.startsWith('--')) throw new Error('--before needs a folder');
      opts.before = dir;
    } else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}`);
    else opts.suites.push(arg);
  }
  if (opts.match && opts.record) throw new Error('--record saves a new reference and --match compares with the old one: use one of them');
  if (opts.suites.length === 0) opts.suites.push('all');
  return opts;
}

function validateSuite(suite, file) {
  const flag = (v) => v === undefined || typeof v === 'boolean';
  const runnable = (s) => (s.pending === undefined ? typeof s.run === 'function' : typeof s.pending === 'string' && s.pending.length > 0);
  const ok = suite && typeof suite.id === 'string' && typeof suite.title === 'string' && Array.isArray(suite.scenarios) && flag(suite.optIn) && flag(suite.keepBuild) &&
    (suite.lanes === undefined || (Number.isInteger(suite.lanes) && suite.lanes > 0)) &&
    suite.scenarios.every((s) => typeof s.id === 'string' && typeof s.title === 'string' && runnable(s) && flag(s.needsBackend));
  if (!ok) throw new Error(`${file} must export default {id, title, optIn?, keepBuild?, lanes?, scenarios: [{id, title, needsBackend?, run(ctx) | pending: '<why>'}]}`);
  return suite;
}

export async function loadSuites(dir = SUITES_DIR) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.mjs')).sort();
  const suites = [];
  for (const file of files) {
    const mod = await import(pathToFileURL(path.join(dir, file)).href);
    suites.push(validateSuite(mod.default, file));
  }
  return suites;
}

/** `all` means every suite that is not opt-in; an opt-in suite runs only when named. */
export function selectSuites(available, opts) {
  const ids = available.map((s) => s.id);
  const everyDefault = available.filter((s) => !s.optIn).map((s) => s.id);
  const named = opts.suites.filter((id) => id !== 'all');
  const wanted = opts.suites.includes('all') ? [...new Set([...everyDefault, ...named])] : named;
  const missing = wanted.filter((id) => !ids.includes(id));
  if (missing.length > 0) throw new Error(`No suite named ${missing.join(', ')}. Available: ${ids.join(', ') || '(none)'}`);
  const selected = available
    .filter((s) => wanted.includes(s.id))
    .map((s) => ({ ...s, scenarios: opts.only.length > 0 ? s.scenarios.filter((sc) => opts.only.includes(sc.id)) : s.scenarios }))
    .filter((s) => s.scenarios.length > 0);
  if (selected.length === 0) throw new Error(`No scenario matched --only ${opts.only.join(', ')}`);
  return selected;
}

/** Scenarios need the local Appwrite stack unless they say `needsBackend: false` or are pending. */
export function needsBackend(suites) {
  return suites.some((s) => s.scenarios.some((sc) => !sc.pending && sc.needsBackend !== false));
}

async function leftoverProcesses(run) {
  const find = async () => [...(await pidsMentioning(run.tmpRoot)), ...(await pidsMentioning(run.runDir))];
  const deadline = Date.now() + 8_000;
  let found = await find();
  while (found.length > 0 && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    found = await find();
  }
  for (const p of found) {
    try {
      process.kill(p.pid, 'SIGKILL');
    } catch {
      // Gone between ps and kill.
    }
  }
  return found.map((p) => `${p.pid} ${p.command.slice(0, 160)}`);
}

function createFinisher(run, reporter) {
  let finishing = null;
  return (reason) => {
    finishing ??= (async () => {
      if (reason) reporter.log(`stopping: ${reason}`);
      const t0 = Date.now();
      const failures = await run.runCleanup();
      const leftovers = await leftoverProcesses(run).catch((err) => [`process check failed: ${err.message}`]);
      for (const l of leftovers) reporter.log(`   leftover process killed: ${l}`);
      reporter.setCleanup({ durationMs: Date.now() - t0, failures, leftoverProcesses: leftovers, keptRoots: run.keep ? run.tmpRoot : null });
      return reporter.summary();
    })();
    return finishing;
  };
}

async function runScenario(suite, sc, { run, env, options, reporter, name }) {
  if (sc.pending) {
    reporter.pending(suite, sc);
    return;
  }
  let close = null;
  let devices = () => [];
  await reporter.scenario(suite, sc, async (step) => {
    // Scenarios side by side share the log, so each of their steps says whose it is.
    const named = name ? (msg) => step(`${sc.id}: ${msg}`) : step;
    const scoped = scenarioContext({ run, env, step: named, options, scenario: `${suite.id}/${sc.id}` });
    close = scoped.close;
    devices = scoped.ctx.liveDevices;
    await sc.run(scoped.ctx);
  }, () => devices());
  await close?.().catch((err) => reporter.log(`   closing devices failed: ${err.message}`));
}

/** Runs each suite's scenarios in order, `suite.lanes` of them side by side (1 unless the suite says more). */
export async function runScenarios(suites, { run, env, options, reporter, isAborted }) {
  for (const suite of suites) {
    const waiting = [...suite.scenarios];
    const lanes = Math.min(suite.lanes ?? 1, waiting.length);
    const lane = async () => {
      while (waiting.length > 0 && !isAborted()) await runScenario(suite, waiting.shift(), { run, env, options, reporter, name: lanes > 1 });
    };
    await Promise.all(Array.from({ length: lanes }, lane));
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const available = await loadSuites();
  if (opts.help) {
    console.log(usage(available));
    return 0;
  }
  const suites = selectSuites(available, opts);
  const backend = needsBackend(suites);
  const run = createRunContext({ keep: opts.keep });
  const reporter = createReporter(run, { strict: opts.strict });
  const finish = createFinisher(run, reporter);
  // A rejected promise nobody awaited would end the process before cleanup; it fails the run instead.
  process.on('unhandledRejection', (err) => reporter.runError(err));
  process.on('uncaughtException', (err) => reporter.runError(err));
  let aborted = false;
  installSignalHandlers(run, async (signal) => {
    aborted = true;
    await finish(`received ${signal}`);
  });
  run.onCleanup('delete test users', deleteTestUsers);
  reporter.log(`run ${run.runId}: ${suites.map((s) => `${s.id}(${s.scenarios.map((sc) => sc.id).join(',')})`).join(' ')}`);
  reporter.log(`artifacts: ${run.runDir}`);

  try {
    const notes = await reporter.phase('preflight', () => preflight({ backend }));
    for (const n of notes) reporter.log(`   ${n}`);
    if (backend) {
      const sbLog = (m) => reporter.log(`   ${m}`);
      sbLog.file = (name) => run.logPath(name);
      await reporter.phase('appwrite', async () => {
        await ensureLocalAppwrite(sbLog);
        const swept = await sweepStaleTestUsers();
        if (swept > 0) sbLog(`removed ${swept} stale verify users from earlier runs`);
      });
    } else {
      reporter.log('   no selected scenario needs Appwrite: the appwrite phase is skipped');
    }
    const keepBuild = suites.every((s) => s.keepBuild);
    const mainJs = await reporter.phase('build', () => (keepBuild ? buildOnce(run) : buildForRun(run)));
    const vite = await reporter.phase('vite', async () => startVite(run, await freePort(), { ownCache: keepBuild }));
    reporter.log(`   renderer served at ${vite.url}`);
    const options = { strict: opts.strict, before: opts.before, record: opts.record, match: opts.match };
    await runScenarios(suites, { run, env: { mainJs, devServerUrl: vite.url }, options, reporter, isAborted: () => aborted });
  } catch (err) {
    // A failed phase is already in the report; anything else is recorded here. Cleanup still runs.
    if (!reporter.results.phases.some((p) => p.status === 'fail')) reporter.runError(err);
  }
  return finish(aborted ? 'interrupted' : null);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`[verify] ${err.message}`);
      process.exit(2);
    },
  );
}
