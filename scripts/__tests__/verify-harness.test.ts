// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

interface RunContext {
  tmpRoot: string;
  runDir: string;
  deviceRoot(name: string): string;
  claimDevice(name: string, owner: string): void;
  onCleanup(label: string, fn: () => unknown): () => Promise<void>;
  runCleanup(): Promise<unknown>;
}

interface Scenario { id: string; title: string; needsBackend?: boolean; run(): void }
interface Suite { id: string; title: string; optIn?: boolean; scenarios: Scenario[] }
interface Opts { suites: string[]; only: string[]; keep: boolean; strict: boolean; before: string | null; help: boolean }

// The harness is plain .mjs without type declarations.
const runner = (await import('../verify/run.mjs' as string)) as {
  parseArgs(argv: string[]): Opts;
  selectSuites(available: Suite[], opts: Opts): Suite[];
  needsBackend(suites: Suite[]): boolean;
  usage(suites: Suite[]): string;
  loadSuites(dir?: string): Promise<Suite[]>;
};
const { parseArgs } = runner;
const { scenarioContext } = (await import('../verify/lib/context.mjs' as string)) as {
  scenarioContext(arg: { run: unknown; env: unknown; step: (m: string) => void; options?: { strict?: boolean; before?: string } }): { ctx: { options: { strict: boolean; before: string | null } } };
};
const { redact } = (await import('../verify/lib/redact.mjs' as string)) as { redact(text: string): string };
const { createRunContext, freePort, pruneOldRuns, stillRunning } = (await import('../verify/lib/run-context.mjs' as string)) as {
  createRunContext(opts?: { keep?: boolean }): RunContext;
  freePort(): Promise<number>;
  pruneOldRuns(dir: string): void;
  stillRunning(runDir: string): boolean;
};

describe('verify run.mjs parseArgs', () => {
  it('defaults to every suite', () => {
    expect(parseArgs([])).toEqual({ suites: ['all'], only: [], keep: false, strict: false, before: null, help: false });
  });

  it('reads suites, repeated --only, --keep, --strict and --before', () => {
    expect(parseArgs(['sync', 'mcp', '--only', 'a', '--only', 'b', '--keep', '--strict', '--before', '/ref dir'])).toEqual({
      suites: ['sync', 'mcp'], only: ['a', 'b'], keep: true, strict: true, before: '/ref dir', help: false,
    });
  });

  it('rejects unknown options and a bare --only', () => {
    expect(() => parseArgs(['--fast'])).toThrow('Unknown option --fast');
    expect(() => parseArgs(['--only'])).toThrow('--only needs a scenario id');
    expect(() => parseArgs(['--only', '--keep'])).toThrow('--only needs a scenario id');
    expect(() => parseArgs(['--before'])).toThrow('--before needs a folder');
  });
});

const scenario = (id: string, needsBackend?: boolean): Scenario => ({ id, title: id, run() {}, ...(needsBackend === undefined ? {} : { needsBackend }) });
const SUITES: Suite[] = [
  { id: 'mcp', title: 'MCP', scenarios: [scenario('m1')] },
  { id: 'restyle', title: 'Layout reference', optIn: true, scenarios: [scenario('screens', false), scenario('sidebar-signed-in', true)] },
  { id: 'smoke', title: 'Smoke', scenarios: [scenario('two-devices'), scenario('ipc-and-mcp')] },
];
const opts = (argv: string[]) => parseArgs(argv);
const ids = (suites: Suite[]) => suites.map((s) => `${s.id}(${s.scenarios.map((sc) => sc.id).join(',')})`);

describe('verify run.mjs suite selection', () => {
  it('skips opt-in suites in all', () => {
    expect(ids(runner.selectSuites(SUITES, opts([])))).toEqual(['mcp(m1)', 'smoke(two-devices,ipc-and-mcp)']);
  });

  it('runs an opt-in suite when it is named, alone or next to all', () => {
    expect(ids(runner.selectSuites(SUITES, opts(['restyle'])))).toEqual(['restyle(screens,sidebar-signed-in)']);
    expect(ids(runner.selectSuites(SUITES, opts(['all', 'restyle'])))).toHaveLength(3);
  });

  it('runs only the named suites and scenarios', () => {
    expect(ids(runner.selectSuites(SUITES, opts(['smoke'])))).toEqual(['smoke(two-devices,ipc-and-mcp)']);
    expect(ids(runner.selectSuites(SUITES, opts(['restyle', '--only', 'screens'])))).toEqual(['restyle(screens)']);
    expect(() => runner.selectSuites(SUITES, opts(['nope']))).toThrow('No suite named nope');
  });

  it('starts Appwrite only when a selected scenario needs it', () => {
    expect(runner.needsBackend(runner.selectSuites(SUITES, opts(['restyle', '--only', 'screens'])))).toBe(false);
    expect(runner.needsBackend(runner.selectSuites(SUITES, opts(['restyle'])))).toBe(true);
    expect(runner.needsBackend(runner.selectSuites(SUITES, opts(['smoke'])))).toBe(true);
  });

  it('lists the opt-in suites and --strict in --help', () => {
    const help = runner.usage(SUITES);
    expect(help).toContain('--strict');
    expect(help).toContain('--before <dir>');
    expect(help).toMatch(/Opt-in suites[^\n]*\n\s+restyle\s+Layout reference/);
    expect(help).not.toMatch(/^\s+smoke\s/m);
  });

  it('loads the real suites: restyle is opt-in and all leaves it out', async () => {
    const real = await runner.loadSuites();
    expect(real.find((s) => s.id === 'restyle')?.optIn).toBe(true);
    expect(runner.selectSuites(real, opts([])).map((s) => s.id)).not.toContain('restyle');
    const restyle = runner.selectSuites(real, opts(['restyle']))[0];
    expect(restyle.scenarios.filter((sc) => sc.needsBackend).map((sc) => sc.id)).toEqual(['sidebar-signed-in']);
    expect(restyle.scenarios.every((sc) => typeof sc.needsBackend === 'boolean')).toBe(true);
  });

  it('runs chats on the real Claude Code and Codex only when the real-providers suite is named', async () => {
    const real = await runner.loadSuites();
    expect(real.find((s) => s.id === 'real-providers')?.optIn).toBe(true);
    expect(runner.selectSuites(real, opts([])).map((s) => s.id)).not.toContain('real-providers');
    const named = runner.selectSuites(real, opts(['real-providers']))[0];
    expect(named.scenarios.map((sc) => sc.id)).toEqual([
      'claude-reply', 'claude-tool-call', 'claude-saved', 'codex-reply', 'codex-tool-call', 'codex-saved',
      'claude-crash-continue', 'claude-version', 'claude-suspended-question', 'claude-memory', 'codex-memory',
    ]);
  });

  it('hands --strict and --before to the scenario context', () => {
    const step = () => {};
    expect(scenarioContext({ run: {}, env: {}, step, options: { strict: true, before: '/r' } }).ctx.options).toEqual({ strict: true, before: '/r' });
    expect(scenarioContext({ run: {}, env: {}, step }).ctx.options).toEqual({ strict: false, before: null });
  });
});

const { writeLauncher } = (await import('../verify/lib/launcher.mjs' as string)) as { writeLauncher(root: string, opts: { version: string }): string };

describe('verify launcher', () => {
  it('writes a main module that parses, keeps popups only on request and records shortcuts', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher '));
    try {
      const main = path.join(writeLauncher(root, { version: '1.0.0' }), 'main.mjs');
      const check = spawnSync(process.execPath, ['--check', main], { encoding: 'utf8' });
      expect(check.stderr).toBe('');
      expect(check.status).toBe(0);
      const src = fs.readFileSync(main, 'utf8');
      expect(src).toContain("process.env.CV_KEEP_POPUPS === '1'");
      expect(src).toContain("url.includes('/picker.html')");
      expect(src).toContain('globalThis.__cvShortcut');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('installs the movable clock from CV_CLOCK before the app loads, and records the tray', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher '));
    try {
      const dir = writeLauncher(root, { version: '1.0.0' });
      expect(fs.readFileSync(path.join(dir, 'movable-clock.mjs'), 'utf8')).toBe(
        fs.readFileSync(path.join(__dirname, '..', 'verify', 'lib', 'movable-clock.mjs'), 'utf8'),
      );
      const src = fs.readFileSync(path.join(dir, 'main.mjs'), 'utf8');
      expect(src).toContain("import { clockFromLaunchEnv } from './movable-clock.mjs';");
      const installed = src.indexOf('globalThis.__cvClock = clockFromLaunchEnv(globalThis, process.env);');
      expect(installed).toBeGreaterThan(-1);
      expect(installed).toBeLessThan(src.indexOf('await import(pathToFileURL(mainJs).href)'));
      expect(src).toContain('globalThis.__cvTray');
      expect(src).toContain('globalThis.__cvNotifications');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('sets up the device\'s own clipboard before the app loads', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher '));
    try {
      const dir = writeLauncher(root, { version: '1.0.0' });
      expect(fs.readFileSync(path.join(dir, 'private-clipboard.mjs'), 'utf8')).toBe(
        fs.readFileSync(path.join(__dirname, '..', 'verify', 'lib', 'private-clipboard.mjs'), 'utf8'),
      );
      const src = fs.readFileSync(path.join(dir, 'main.mjs'), 'utf8');
      const installed = src.indexOf('installPrivateClipboard(cp);');
      expect(installed).toBeGreaterThan(-1);
      expect(installed).toBeLessThan(src.indexOf('syncBuiltinESMExports();'));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('fixes the system idle time before the app loads, so no device reads the real machine idle time', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher '));
    try {
      const dir = writeLauncher(root, { version: '1.0.0' });
      expect(fs.readFileSync(path.join(dir, 'fixed-idle.mjs'), 'utf8')).toBe(
        fs.readFileSync(path.join(__dirname, '..', 'verify', 'lib', 'fixed-idle.mjs'), 'utf8'),
      );
      const src = fs.readFileSync(path.join(dir, 'main.mjs'), 'utf8');
      expect(src).toContain("import { installFixedIdle } from './fixed-idle.mjs';");
      const installed = src.indexOf('globalThis.__cvIdle = installFixedIdle(powerMonitor);');
      expect(installed).toBeGreaterThan(-1);
      expect(installed).toBeLessThan(src.indexOf('await import(pathToFileURL(mainJs).href)'));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

const { installFixedIdle } = (await import('../verify/lib/fixed-idle.mjs' as string)) as {
  installFixedIdle(pm: { getSystemIdleTime(): number; getSystemIdleState(threshold: number): string }): { seconds: number; idleLock: number; other: number };
};

describe('verify fixed idle time', () => {
  it('answers 0 from the start, then the value the harness sets, and counts reads per caller', () => {
    const pm = { getSystemIdleTime: () => 3_600, getSystemIdleState: () => 'locked' };
    const probe = installFixedIdle(pm);
    expect(pm.getSystemIdleTime()).toBe(0);
    probe.seconds = 360;
    expect(pm.getSystemIdleTime()).toBe(360);
    expect(probe).toEqual({ seconds: 360, idleLock: 0, other: 2 });
  });

  it('answers the idle state from the same seconds, never locked', () => {
    const pm = { getSystemIdleTime: () => 3_600, getSystemIdleState: () => 'locked' };
    const probe = installFixedIdle(pm);
    expect(pm.getSystemIdleState(180)).toBe('active');
    probe.seconds = 180;
    expect([pm.getSystemIdleState(180), pm.getSystemIdleState(181)]).toEqual(['idle', 'active']);
  });
});

describe('verify redact', () => {
  it('masks JWTs, session secrets and Appwrite keys', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.c2lnbmF0dXJlLXZhbHVl';
    const key = `standard_${'ab12'.repeat(32)}`;
    const out = redact(`conduit://auth/callback#user_id=u1&session=abcdefgh1234 ${jwt} ${key} x-conduit-service: s3cr3tvalue99`);
    expect(out).not.toContain(jwt);
    expect(out).not.toContain('abcdefgh1234');
    expect(out).not.toContain(key);
    expect(out).not.toContain('s3cr3tvalue99');
  });

  it('keeps short flag values readable', () => {
    expect(redact('has access_token: true')).toBe('has access_token: true');
  });
});

describe('verify run context', () => {
  it('finds a port nothing is listening on', async () => {
    const port = await freePort();
    await new Promise<void>((resolve, reject) => {
      const server = net.createServer().once('error', reject).listen(port, '127.0.0.1', () => server.close(() => resolve()));
    });
    expect(port).not.toBe(1420);
  });

  it('validates device names and runs cleanup newest first, once', async () => {
    const run = createRunContext();
    try {
      expect(() => run.deviceRoot('Bad Name')).toThrow('Device name');
      expect(run.deviceRoot('a1')).toBe(`${run.tmpRoot}/a1`);
      const order: string[] = [];
      run.onCleanup('first', () => { order.push('first'); });
      run.onCleanup('second', () => { order.push('second'); });
      await run.runCleanup();
      await run.runCleanup();
      expect(order).toEqual(['second', 'first']);
      expect(fs.existsSync(run.tmpRoot)).toBe(false);
    } finally {
      fs.rmSync(run.runDir, { recursive: true, force: true });
      fs.rmSync(run.tmpRoot, { recursive: true, force: true });
    }
  });

  it("bounds a scenario's own early stop of a cleanup step by the same limit as run cleanup", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const run = createRunContext();
    try {
      const stop = run.onCleanup('a server that never closes', () => new Promise(() => {}));
      const stopped = expect(stop()).rejects.toThrow('cleanup "a server that never closes" timed out after 45000 ms');
      await vi.advanceTimersByTimeAsync(45_000);
      await stopped;
      await stop();
    } finally {
      vi.useRealTimers();
      await run.runCleanup();
      fs.rmSync(run.runDir, { recursive: true, force: true });
    }
  });

  it('marks its folder as a run that is still going', () => {
    const run = createRunContext();
    try {
      expect(stillRunning(run.runDir)).toBe(true);
    } finally {
      fs.rmSync(run.runDir, { recursive: true, force: true });
      fs.rmSync(run.tmpRoot, { recursive: true, force: true });
    }
  });

  it('does not prune the folder of a run that is still going, however old', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-prune-'));
    try {
      const names = Array.from({ length: 22 }, (_, i) => `202801${String(i + 1).padStart(2, '0')}-000000-aaaaaa`);
      for (const name of names) fs.mkdirSync(path.join(dir, name));
      fs.writeFileSync(path.join(dir, names[0], 'running.pid'), String(process.pid));
      pruneOldRuns(dir);
      expect(fs.readdirSync(dir).sort()).toEqual([names[0], ...names.slice(2)]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a device name another scenario of the run already used', () => {
    const run = createRunContext();
    try {
      run.claimDevice('c1', 'backup/cloud-backup-plan-gate');
      expect(() => run.claimDevice('c1', 'backup/cloud-backup-plan-gate')).not.toThrow();
      expect(() => run.claimDevice('c1', 'copies/provider-conflict-copy')).toThrow('already used by backup/cloud-backup-plan-gate');
      expect(() => run.claimDevice('c2', 'copies/provider-conflict-copy')).not.toThrow();
    } finally {
      fs.rmSync(run.runDir, { recursive: true, force: true });
      fs.rmSync(run.tmpRoot, { recursive: true, force: true });
    }
  });
});

interface ScenarioRecord { suite: string; scenario: string; status: string; pending?: string }
interface Reporter {
  results: { scenarios: ScenarioRecord[]; runErrors: Array<{ error: string }> };
  summary(): number;
  runError(err: unknown): void;
}
const { createReporter } = (await import('../verify/lib/report.mjs' as string)) as {
  createReporter(run: unknown, opts?: { strict?: boolean }): Reporter;
};
const { runScenarios } = runner as unknown as {
  runScenarios(suites: unknown[], arg: { run: unknown; env: unknown; options: unknown; reporter: Reporter; isAborted(): boolean }): Promise<void>;
};

function tempDir(prefix: string) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function fakeRun(dir: string) {
  return { runId: 'test', runDir: dir, resultsPath: path.join(dir, 'results.json'), logPath: (n: string) => path.join(dir, n) };
}

describe('pending scenarios', () => {
  async function loadOne(scenarioSource: string) {
    const dir = tempDir('cv-suites-');
    try {
      fs.writeFileSync(path.join(dir, 'later.mjs'), `export default { id: 'later', title: 'Later', scenarios: [${scenarioSource}] };\n`);
      return await runner.loadSuites(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it('loads a scenario that names why it is pending instead of a run function', async () => {
    const [suite] = await loadOne("{ id: 'todo', title: 'Todo', pending: 'needs a later change' }");
    expect(suite.scenarios[0]).toMatchObject({ id: 'todo', pending: 'needs a later change' });
    await expect(loadOne("{ id: 'todo', title: 'Todo' }")).rejects.toThrow('must export default');
    await expect(loadOne("{ id: 'todo', title: 'Todo', pending: '' }")).rejects.toThrow('must export default');
  });

  it('does not start Appwrite for a pending scenario', () => {
    const suites = [{ id: 'later', title: 'Later', scenarios: [{ id: 'todo', title: 'Todo', pending: 'later' }] }];
    expect(runner.needsBackend(suites as unknown as Suite[])).toBe(false);
  });

  it('reports a pending scenario without running it; the run passes unless --strict', async () => {
    for (const strict of [false, true]) {
      const dir = tempDir('cv-report-');
      try {
        const reporter = createReporter(fakeRun(dir), { strict });
        let ran = 0;
        const suites = [{
          id: 'later',
          title: 'Later',
          scenarios: [
            { id: 'now', title: 'Now', run: async () => { ran++; } },
            { id: 'todo', title: 'Todo', pending: 'needs a later change', run: async () => { ran++; } },
          ],
        }];
        await runScenarios(suites, { run: fakeRun(dir), env: {}, options: {}, reporter, isAborted: () => false });
        expect(ran).toBe(1);
        expect(reporter.results.scenarios.map((s) => [s.scenario, s.status, s.pending ?? null])).toEqual([
          ['now', 'pass', null],
          ['todo', 'pending', 'needs a later change'],
        ]);
        expect(reporter.summary()).toBe(strict ? 1 : 0);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});

describe('failures outside a scenario', () => {
  it('fail the run, with the error redacted in results.json', async () => {
    const dir = tempDir('cv-report-');
    try {
      const reporter = createReporter(fakeRun(dir));
      await runScenarios([{ id: 'ok', title: 'Ok', scenarios: [{ id: 'one', title: 'One', run: async () => {} }] }], { run: fakeRun(dir), env: {}, options: {}, reporter, isAborted: () => false });
      reporter.runError(new Error('socket hang up refresh_token=abcdefghijkl'));
      expect(reporter.summary()).toBe(1);
      const saved = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8')) as { status: string; runErrors: Array<{ error: string }> };
      expect(saved.status).toBe('fail');
      expect(saved.runErrors).toHaveLength(1);
      expect(saved.runErrors[0].error).toContain('socket hang up');
      expect(saved.runErrors[0].error).not.toContain('abcdefghijkl');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the agent suites', () => {
  it('approvals and external-agents each have a runnable scenario, the rest pending with a reason', async () => {
    const real = await runner.loadSuites();
    for (const id of ['approvals', 'external-agents']) {
      const suite = real.find((s) => s.id === id);
      expect(suite, id).toBeDefined();
      expect(suite?.optIn, id).toBeUndefined();
      const scenarios = (suite?.scenarios ?? []) as Array<Scenario & { pending?: string }>;
      expect(scenarios.filter((sc) => !sc.pending).length, id).toBeGreaterThanOrEqual(1);
      expect(scenarios.filter((sc) => sc.pending).every((sc) => sc.pending!.length > 0), id).toBe(true);
    }
  });
});

describe('the trust suite', () => {
  it('runs its plumbing and clock checks without the backend, its account and team checks against it, with no check left pending', async () => {
    const real = await runner.loadSuites();
    const suite = real.find((s) => s.id === 'trust');
    expect(suite?.optIn).toBeUndefined();
    const scenarios = (suite?.scenarios ?? []) as Array<Scenario & { pending?: string }>;
    expect(scenarios.filter((sc) => !sc.pending).map((sc) => [sc.id, sc.needsBackend])).toEqual([
      ['close-to-tray', false],
      ['restart', false],
      ['move-the-clock', false],
      ['grant-and-remove', false],
      ['team-vault-needs-admin', undefined],
      ['start-unlock-after-restart', false],
      ['ends-on-sign-out', undefined],
      ['ends-on-password-change', undefined],
      ['ends-on-lost-rights', undefined],
      ['ends-on-leaving-team', undefined],
      ['owner-keeps-vaults-when-team-ends', undefined],
      ['ends-after-30-days-unused', false],
      ['sleep-gap-counted', false],
      ['close-to-tray-keeps-trusted-open', false],
      ['screen-lock-keeps-trusted-open', false],
      ['chats-run-with-window-closed', false],
      ['admin-blocks-trust-ends', undefined],
      ['web-session-window-closed', false],
      ['agent-web-session-window-closed', false],
      ['web-pages-run-no-xslt', false],
      ['untrusted-certificate-site', false],
    ]);
    expect(scenarios.filter((sc) => sc.pending)).toEqual([]);
  });
});

describe('the chats suite', () => {
  it('runs its stand-in checks without the backend and lists every chat check still to build as pending', async () => {
    const real = await runner.loadSuites();
    const suite = real.find((s) => s.id === 'chats');
    expect(suite?.optIn).toBeUndefined();
    const scenarios = (suite?.scenarios ?? []) as Array<Scenario & { pending?: string }>;
    expect(scenarios.filter((sc) => !sc.pending).map((sc) => [sc.id, sc.needsBackend])).toEqual([
      ['provider-check-on-stand-ins', false],
      ['claude-signed-out', false],
      ['send-and-reply', false],
      ['codex-reply', false],
      ['tool-call-asks', false],
      ['model-per-chat', false],
      ['effort-per-chat', false],
      ['new-chat-defaults', false],
      ['saved-across-restart', false],
      ['codex-saved-across-restart', false],
      ['two-chats-at-once', false],
      ['rewind-branch', false],
      ['screenshots-in-settings', false],
      ['vault-reach', false],
      ['codex-rewind-branch', false],
      ['refuses-device-without-stand-ins', false],
      ['restart-shows-paused', false],
      ['lock-all-vaults-in-use', false],
      ['lock-vault-in-use', false],
      ['header-fits-narrow-pane', false],
      ['reply-wraps-in-pane', false],
      ['list-dialog-survives-resize', false],
      ['window-never-slides', false],
      ['agent-session-stays-in-chat', false],
      ['chat-sessions-in-chat-tab', false],
      ['thinking-inline', false],
      ['chats-named-after-first-message', false],
      ['stays-fast-and-in-place', false],
      ['waiting-read-mid-reply', false],
      ['codex-waiting-read-mid-reply', false],
      ['stop-holds-waiting', false],
      ['codex-stop-holds-waiting', false],
      ['send-now', false],
      ['codex-send-now', false],
      ['change-waiting', false],
      ['waiting-kept-after-quit', false],
      ['waiting-kept-after-kill', false],
      ['maybe-read-stays-behind', false],
      ['lock-holds-waiting', false],
    ]);
    expect(scenarios.filter((sc) => sc.pending).map((sc) => sc.id)).toEqual([]);
    expect(scenarios.filter((sc) => sc.pending).every((sc) => sc.pending!.startsWith('needs '))).toBe(true);
  });

  it('the approvals suite runs its chat modes check and holds the chat checks it will run as pending; the external-agents suite runs its terminal chat check', async () => {
    const real = await runner.loadSuites();
    const pendingIds = (id: string) =>
      ((real.find((s) => s.id === id)?.scenarios ?? []) as Array<Scenario & { pending?: string }>).filter((sc) => sc.pending).map((sc) => sc.id);
    expect(pendingIds('approvals')).toEqual([]);
    expect(pendingIds('external-agents')).toEqual([]);
    expect(real.find((s) => s.id === 'external-agents')?.scenarios.map((sc) => sc.id)).toContain('terminal-chat-gated');
    expect(real.find((s) => s.id === 'approvals')?.scenarios.map((sc) => sc.id)).toContain('chat-modes');
    expect(real.find((s) => s.id === 'approvals')?.scenarios.map((sc) => sc.id)).toContain('answer-from-needs-you');
    expect(real.find((s) => s.id === 'approvals')?.scenarios.map((sc) => sc.id)).toContain('answer-from-notification');
  });
});

describe('the scheduled suite', () => {
  it('runs its moved clock checks on the stand-ins, signed in to the backend wherever a run starts, and lists every scheduled chat check still to build as pending', async () => {
    const real = await runner.loadSuites();
    const suite = real.find((s) => s.id === 'scheduled');
    expect(suite?.optIn).toBeUndefined();
    const scenarios = (suite?.scenarios ?? []) as Array<Scenario & { pending?: string }>;
    expect(scenarios.filter((sc) => !sc.pending).map((sc) => [sc.id, sc.needsBackend])).toEqual([
      ['moved-clock-chat-replies', false],
      ['refuses-device-without-stand-ins', false],
      ['run-fires-on-time', true],
      ['run-pauses-on-needs-you', true],
      ['always-ask-in-run-waits', true],
      ['runs-with-window-closed', true],
      ['user-creates-without-question', true],
      ['catch-up-once-after-sleep', true],
      ['catch-up-once-after-restart', true],
      ['waits-on-unlock', true],
      ['free-plan-no-runs', true],
      ['plan-ends-runs-stop-kept', true],
      ['agent-change-always-asks', false],
    ]);
    expect(scenarios.filter((sc) => sc.pending).map((sc) => sc.id)).toEqual([
    ]);
    expect(scenarios.filter((sc) => sc.pending).every((sc) => sc.pending!.startsWith('needs '))).toBe(true);
  });

  it('wraps every runnable scenario in the provider stand-ins guard', async () => {
    const real = await runner.loadSuites();
    const runnable = ((real.find((s) => s.id === 'scheduled')?.scenarios ?? []) as Array<Scenario & { pending?: string; run(ctx: unknown): Promise<void> }>)
      .filter((sc) => !sc.pending && sc.id !== 'refuses-device-without-stand-ins');
    expect(runnable.length).toBeGreaterThan(0);
    for (const sc of runnable) {
      const launched: string[] = [];
      const ctx = {
        providerStandIns: () => ({ env: { CV_PROVIDER_STAND_INS: '/run/provider-stand-ins-1/bin' } }),
        createUser: async (role: string) => ({ id: `user-${role}`, email: `${role}@verify.test`, role }),
        launchDevice: async (name: string) => {
          launched.push(name);
          return { name, page: { url: () => '' } };
        },
        ui: { mainEval: async () => false },
      };
      await expect(sc.run(ctx), sc.id).rejects.toThrow(/provider switch/);
      expect(launched, sc.id).toHaveLength(1);
    }
  });
});

const { mcpServerEnv } =(await import('../verify/lib/mcp.mjs' as string)) as {
  mcpServerEnv(device: { home: string; socketPath: string }, parentEnv: Record<string, string | undefined>): Record<string, string>;
};

describe('the MCP server an outside program starts', () => {
  it('gets only PATH, its HOME, the preview environment and the device socket, nothing from the harness', () => {
    const env = mcpServerEnv({ home: '/tmp/cv-x/m/home', socketPath: '/tmp/cv-x/m/conduit.sock' }, { PATH: '/bin', CONDUIT_AGENT_TOKEN: 't', SECRET: 's' });
    expect(env).toEqual({ PATH: '/bin', HOME: '/tmp/cv-x/m/home', CONDUIT_ENV: 'preview', CONDUIT_SOCKET_PATH: '/tmp/cv-x/m/conduit.sock' });
  });
});

const { colorSchemeOption, seededSettings } = (await import('../verify/lib/app.mjs' as string)) as {
  colorSchemeOption(opts: Record<string, unknown>): { colorScheme?: string | null };
  seededSettings(existing: Record<string, unknown>, overrides: Record<string, unknown>): Record<string, unknown>;
};

describe('the settings a device starts with', () => {
  it('turns "Allow external agents" on for the harness\'s own MCP clients, with no update notice', () => {
    expect(seededSettings({}, {})).toMatchObject({ allow_external_agents: true, external_agents_notice_seen: true });
  });

  it("keeps the app's own default when a scenario leaves the switch out, and what a relaunched device saved", () => {
    const fresh = JSON.parse(JSON.stringify(seededSettings({}, { allow_external_agents: undefined })));
    expect(fresh).not.toHaveProperty('allow_external_agents');
    expect(seededSettings({ allow_external_agents: false }, {})).toMatchObject({ allow_external_agents: false });
  });
});

describe('chat naming on a device', () => {
  it('is off unless a scenario turns it on, so titles stay first messages and stand-ins see only the chat', () => {
    expect(seededSettings({}, {})).toMatchObject({ name_chats_automatically: false });
    expect(seededSettings({}, { name_chats_automatically: true })).toMatchObject({ name_chats_automatically: true });
  });
});

describe('the emulated system mode of a device', () => {
  it("leaves Playwright's default light when no colorScheme is asked for", () => {
    expect(colorSchemeOption({})).toEqual({});
  });

  it('passes a mode, or null for the machine mode, to electron.launch', () => {
    expect(colorSchemeOption({ colorScheme: 'dark' })).toEqual({ colorScheme: 'dark' });
    expect(colorSchemeOption({ colorScheme: 'light' })).toEqual({ colorScheme: 'light' });
    expect(colorSchemeOption({ colorScheme: null })).toEqual({ colorScheme: null });
  });

  it('rejects anything else', () => {
    expect(() => colorSchemeOption({ colorScheme: 'sepia' })).toThrow('colorScheme must be one of');
    expect(() => colorSchemeOption({ colorScheme: undefined })).toThrow('colorScheme must be one of');
  });
});
