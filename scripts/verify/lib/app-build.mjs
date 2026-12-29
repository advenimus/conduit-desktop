// Builds the main process and MCP server for a run, and serves the renderer from a private Vite.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { REPO, VERIFY_DIR } from './run-context.mjs';
import { runCommand, startBackground, stopProcessGroup, tailFile } from './proc.mjs';

const TSC = path.join(REPO, 'node_modules', 'typescript', 'bin', 'tsc');
const VITE = path.join(REPO, 'node_modules', 'vite', 'bin', 'vite.js');
const VITE_READY_TIMEOUT_MS = 90_000;

function buildEnv() {
  return { ...process.env, CONDUIT_ENV: 'preview' };
}

function removeCompiledTests(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (!entry.isDirectory()) continue;
    if (entry.name === '__tests__') fs.rmSync(full, { recursive: true, force: true });
    else removeCompiledTests(full);
  }
}

/**
 * Compiles electron/ into .verify/<runId>/dist-electron (inside the repo so node_modules resolve),
 * mcp/ into mcp/dist, and the agent helper the MCP client and the app use. Returns the main.js path.
 */
export async function buildForRun(run) {
  const outDir = path.join(run.runDir, 'dist-electron');
  const logFile = run.logPath('build.log');
  run.onCleanup(run.keep ? 'keep compiled main process (--keep)' : 'remove compiled main process', () => {
    if (!run.keep) fs.rmSync(outDir, { recursive: true, force: true });
  });
  await runCommand(process.execPath, [TSC, '-p', path.join(REPO, 'electron', 'tsconfig.json'), '--outDir', outDir], {
    cwd: REPO,
    env: buildEnv(),
    logFile,
    timeoutMs: 5 * 60_000,
    label: 'tsc electron',
  });
  // tsc emits the unit tests too; vitest must never pick up copies from a run directory.
  removeCompiledTests(outDir);
  await runCommand('npx', ['tsc'], { cwd: path.join(REPO, 'mcp'), env: buildEnv(), logFile, timeoutMs: 5 * 60_000, label: 'tsc mcp' });
  await runCommand(process.execPath, [path.join(REPO, 'scripts', 'agent-helper', 'build.mjs')], {
    cwd: REPO,
    env: buildEnv(),
    logFile,
    timeoutMs: 5 * 60_000,
    label: 'agent helper',
  });
  // Dev builds read tray icons and window icons from <dist-electron>/../resources and ../build.
  for (const dir of ['resources', 'build']) {
    const link = path.join(run.runDir, dir);
    if (!fs.existsSync(link)) fs.symlinkSync(path.join(REPO, dir), link, 'dir');
  }
  const mainJs = path.join(outDir, 'main.js');
  if (!fs.existsSync(mainJs)) throw new Error(`Build finished but ${mainJs} is missing`);
  return mainJs;
}

const BUILDS_DIR = path.join(VERIFY_DIR, 'builds');
const KEEP_BUILDS = 3;
/** Everything the main process, the MCP server and the agent helper are compiled from. */
const BUILD_SOURCES = ['electron', 'mcp/src', 'mcp/package.json', 'mcp/tsconfig.json', 'scripts/agent-helper', 'scripts/mac-sign.cjs', 'build/entitlements.agent-helper.plist', 'package-lock.json'];

function filesUnder(entry) {
  if (!fs.existsSync(entry)) return [];
  if (!fs.statSync(entry).isDirectory()) return [entry];
  return fs.readdirSync(entry, { withFileTypes: true })
    .filter((e) => e.name !== '__tests__' && e.name !== 'node_modules' && e.name !== '.DS_Store')
    .flatMap((e) => filesUnder(path.join(entry, e.name)));
}

function sourcesKey() {
  const hash = crypto.createHash('sha256');
  for (const file of BUILD_SOURCES.flatMap((s) => filesUnder(path.join(REPO, s))).sort()) {
    hash.update(path.relative(REPO, file)).update('\0').update(fs.readFileSync(file)).update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

/**
 * buildForRun, kept between runs: the same sources are compiled once and the next run starts right
 * away. For suites that only look at the app (a suite with `keepBuild: true`), so an agent that changes
 * only the renderer does not wait for the main process to compile. Safe when several runs start at once.
 */
export async function buildOnce(run) {
  const kept = path.join(BUILDS_DIR, sourcesKey());
  const mainJs = path.join(kept, 'dist-electron', 'main.js');
  if (fs.existsSync(mainJs) && fs.existsSync(path.join(REPO, 'mcp', 'dist')) && fs.existsSync(path.join(REPO, 'mcp', 'helper'))) {
    fs.utimesSync(kept, new Date(), new Date());
    return mainJs;
  }
  const built = await buildForRun(run);
  const fresh = path.join(run.runDir, 'kept-build');
  fs.mkdirSync(fresh);
  fs.renameSync(path.dirname(built), path.join(fresh, 'dist-electron'));
  for (const dir of ['resources', 'build']) fs.symlinkSync(path.join(REPO, dir), path.join(fresh, dir), 'dir');
  fs.mkdirSync(BUILDS_DIR, { recursive: true });
  try {
    fs.renameSync(fresh, kept);
  } catch (err) {
    if (!fs.existsSync(mainJs)) throw err;
    fs.rmSync(fresh, { recursive: true, force: true });
  }
  const builds = fs.readdirSync(BUILDS_DIR).map((n) => path.join(BUILDS_DIR, n)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  for (const old of builds.slice(KEEP_BUILDS)) fs.rmSync(old, { recursive: true, force: true });
  return mainJs;
}

// StrictMode mounts everything twice in development, which a packaged app never does: a new dialog's first field
// is left and entered again, so it would open with its error showing.
const NO_STRICT_MODE = `config.plugins.push({
  name: 'no-strict-mode',
  enforce: 'pre',
  transform: (code, id) => (id.endsWith('/src/main.tsx') ? code.replaceAll('React.StrictMode', 'React.Fragment') : null),
});
`;

// A reload of the page drops the app's state (an open dialog, say), so nothing may cause one mid-run.
// The dependency scan runs on every run (optimizeDeps.force): a kept cache skips it, so an import added
// since the last run is first met mid-scenario, and Vite then reloads the page. Nothing is watched
// (watch null; mergeConfig skips nulls, so it is set after the merge): a change to the checkout during
// a run, such as a merge, would reload the page too. The renderer stays as the run started, like the
// main process compiled for it.
export function writeViteConfig(run, port, { ownCache = false, strict = true } = {}) {
  const file = path.join(run.runDir, 'vite.config.mjs');
  const cacheDir = path.join(ownCache ? run.runDir : VERIFY_DIR, 'vite-cache');
  fs.writeFileSync(file, `import { mergeConfig } from 'vite';
import base from ${JSON.stringify(path.join(REPO, 'vite.config.ts'))};

const config = mergeConfig(base, {
  cacheDir: ${JSON.stringify(cacheDir)},
  optimizeDeps: { force: true },
  server: { port: ${port}, strictPort: true },
});
config.server.watch = null;
${strict ? '' : NO_STRICT_MODE}export default config;
`);
  return file;
}

async function waitForHttp(url, child, logFile) {
  const deadline = Date.now() + VITE_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Vite exited with code ${child.exitCode}\n${tailFile(logFile)}`);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (res.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Vite did not answer on ${url} within ${VITE_READY_TIMEOUT_MS / 1000} s\n${tailFile(logFile)}`);
}

/**
 * Serves the renderer on `port` (never 1420, which the user's own dev app may hold). Uses its own
 * dependency cache so it cannot disturb a dev server running from the same worktree. `ownCache` gives the
 * run a cache of its own, for runs that may go side by side in one checkout; it is removed at cleanup.
 */
export async function startVite(run, port, { ownCache = false, strict = true } = {}) {
  const logFile = run.logPath('vite.log');
  const config = writeViteConfig(run, port, { ownCache, strict });
  if (ownCache) run.onCleanup("remove the run's Vite cache", () => fs.rmSync(path.join(run.runDir, 'vite-cache'), { recursive: true, force: true }));
  const child = startBackground(process.execPath, [VITE, '--config', config, '--port', String(port), '--strictPort'], {
    cwd: REPO,
    env: buildEnv(),
    logFile,
  });
  const stop = run.onCleanup('stop Vite', () => stopProcessGroup(child));
  const url = `http://localhost:${port}`;
  try {
    await waitForHttp(url, child, logFile);
  } catch (err) {
    await stop();
    throw err;
  }
  return { url, port, pid: child.pid, stop };
}
