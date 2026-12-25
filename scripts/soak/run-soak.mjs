// Soak run of the packaged test copy (package-test-copy.mjs) with no window: a signed-in test user on
// the local Appwrite stack, a trusted synced vault, web sessions in the hidden session host, a VNC
// session on the harness's TigerVNC container, a local shell, SSH sessions opened and closed, and a
// terminal chat on the Claude stand-in. Once set up, the window is closed to the tray and two agents
// (an outside MCP client and the terminal chat) do light, repeated work while every process is
// sampled each minute. At the end the window is opened again and the app quits normally.
//
//   node scripts/soak/run-soak.mjs --app <ConduitSoak.app> [--minutes 30] [--out <folder>]
//        [--owner-lock-sleep] [--no-vnc] [--sample-seconds 60] [--keep]
//
// --owner-lock-sleep: for a person at the Mac. It asks them to lock the screen and to sleep and wake
// the Mac during the run, notices both, and says whether the sessions kept working after each.
// Everything it starts is stopped and deleted at the end, test user included.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { connectPage, findPage } from './lib/cdp.mjs';
import { createSampler } from './lib/sampler.mjs';
import { connectAgent } from './lib/agent.mjs';
import { startPages, startSsh, startVnc } from './lib/targets.mjs';
import { runTasks, soakTasks } from './lib/workload.mjs';
import { summarize, toMarkdown } from './lib/report.mjs';
import { createTestUser, deleteTestUsers, passwordSession, stackEnv } from '../verify/lib/backend.mjs';
import { prepareProviderStandIns } from '../verify/lib/provider-stand-ins.mjs';
import { freePort } from '../verify/lib/run-context.mjs';
import { pidsMentioning } from '../verify/lib/proc.mjs';
import { redact } from '../verify/lib/redact.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOAK_BUNDLE_ID = 'com.conduit.soak';
const PRODUCT = 'ConduitSoak';
const VAULT_PASSWORD = 'soak-vault-password-1';
const VNC_PASSWORD = 'soakvnc1';
const SSH_PASSWORD = 'soak-ssh-password-1';
const QUIT_TIMEOUT_MS = 30_000;
const ERROR_LINE = /\b(error|uncaught|unhandled|crash|fatal|EPIPE|ECONNRESET)\b/i;

function parseArgs(argv) {
  const value = (flag, fallback) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : fallback);
  const app = value('--app', null);
  if (!app) throw new Error('usage: node scripts/soak/run-soak.mjs --app <ConduitSoak.app> [--minutes 30] [--out <folder>] [--owner-lock-sleep] [--no-vnc] [--sample-seconds 60] [--keep]');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
  return {
    app: path.resolve(app),
    minutes: Number(value('--minutes', '30')),
    sampleS: Number(value('--sample-seconds', '60')),
    out: path.resolve(value('--out', path.join(os.tmpdir(), `conduit-soak-${stamp}`))),
    owner: argv.includes('--owner-lock-sleep'),
    vnc: !argv.includes('--no-vnc'),
    keep: argv.includes('--keep'),
    stamp,
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(label, predicate, { timeoutMs = 60_000, intervalMs = 500 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const v = await predicate();
      if (v) return v;
    } catch (err) {
      lastError = err;
    }
    await sleep(intervalMs);
  }
  throw new Error(`${label}: not within ${timeoutMs / 1000} s${lastError ? ` (${lastError.message})` : ''}`);
}

function checkTestCopy(app) {
  const info = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', path.join(app, 'Contents', 'Info.plist')], { encoding: 'utf8' }));
  if (info.CFBundleIdentifier !== SOAK_BUNDLE_ID) throw new Error(`${app} is not the soak test copy (bundle id ${info.CFBundleIdentifier}); build it with scripts/soak/package-test-copy.mjs`);
  return { exe: path.join(app, 'Contents', 'MacOS', PRODUCT), helper: path.join(app, 'Contents', 'Resources', 'agent-helper', 'conduit-mcp') };
}

function signingOf(app) {
  // codesign describes a signature on stderr.
  const described = spawnSync('codesign', ['-dvv', app], { encoding: 'utf8' }).stderr ?? '';
  return /Authority=([^\n]+)/.exec(described)?.[1] ?? 'ad-hoc';
}

function seedSettings(dataDir) {
  const version = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'settings.json'), `${JSON.stringify({
    onboarding_completed: true,
    last_seen_whats_new_version: version,
    analytics_opt_out: true,
    external_agents_notice_seen: true,
  }, null, 2)}\n`);
}

/** Through the app's own requests: it resets agent rules written into the file from outside. */
async function letAgentsWorkUnasked(page) {
  await page.invoke('full_auto_allow_set', { allowed: true });
  const held = await page.invoke('settings_get');
  await page.invoke('settings_save', { settings: { ...held, allow_external_agents: true, external_agent_mode: 'full_auto' } });
}

/** The terminal chat: typing `call <tool> <json>` makes the Claude stand-in call it through Conduit's MCP. */
function terminalChat(page, sessionId, standIn) {
  const toolCalls = () => standIn.state().log.filter((e) => e.kind === 'tool-call');
  return {
    async call(tool, args) {
      const before = toolCalls().length;
      await page.invoke('terminal_write', { sessionId, data: [...Buffer.from(`call ${tool} ${JSON.stringify(args)}\r`)] });
      return waitFor(`the terminal chat's ${tool} call`, () => toolCalls()[before] ?? null, { timeoutMs: 60_000, intervalMs: 250 });
    },
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(opts.out, { recursive: true });
  const runLog = path.join(opts.out, 'run.log');
  const say = (msg) => {
    const line = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
    console.log(line);
    fs.appendFileSync(runLog, `${redact(line)}\n`);
  };
  const cleanups = [];
  const onClose = (label, fn) => cleanups.push({ label, fn });
  const results = [];
  const samples = [];
  const meta = { label: opts.owner ? `${opts.minutes} min with screen lock and sleep` : `${opts.minutes} min`, minutes: opts.minutes, owner: opts.owner, appPath: opts.app, sessions: [] };
  let appProc = null;
  let root = null;
  let exitCode = 1;

  try {
    const { exe, helper } = checkTestCopy(opts.app);
    meta.signing = signingOf(opts.app);
    const backendEnv = stackEnv();
    const health = await fetch(`${backendEnv.APPWRITE_ENDPOINT}/health/version`).catch(() => null);
    if (!health?.ok) throw new Error(`the local Appwrite at ${backendEnv.APPWRITE_ENDPOINT} does not answer; run npm run appwrite:start`);
    say(`test copy ${opts.app} (${meta.signing}); local Appwrite ${backendEnv.APPWRITE_ENDPOINT}; results in ${opts.out}`);

    // Short root: macOS caps socket paths at 104 bytes.
    root = fs.mkdtempSync('/tmp/cs-');
    const home = path.join(root, 'home');
    const dataDir = path.join(root, 'appData', PRODUCT, 'conduit-dev');
    const socketPath = path.join(home, 'Library', 'Application Support', 'conduit-dev', 'conduit.sock');
    fs.mkdirSync(home, { recursive: true });
    seedSettings(dataDir);
    onClose('remove the test data folder', () => (opts.keep ? null : fs.rmSync(root, { recursive: true, force: true })));

    const pages = await startPages();
    onClose('stop the web pages', () => pages.close());
    const ssh = await startSsh();
    onClose('stop the SSH server', () => ssh.close());
    let vnc = null;
    if (opts.vnc) {
      vnc = await startVnc({ password: VNC_PASSWORD, logFile: path.join(opts.out, 'vnc-server.log'), onClose });
      say(`TigerVNC on ${vnc.host}:${vnc.port}`);
    }
    const standIns = prepareProviderStandIns({ tmpRoot: root }, { claude: ['mode-ask'] });

    const user = await createTestUser({ runId: `soak-${opts.stamp}` }, 'pro');
    onClose('delete the test user and its cloud copies', () => deleteTestUsers());
    say(`test user ${user.email} (pro)`);

    const port = await freePort();
    const env = {
      PATH: process.env.PATH,
      USER: process.env.USER,
      LOGNAME: process.env.LOGNAME,
      SHELL: '/bin/zsh',
      LANG: 'en_US.UTF-8',
      TMPDIR: process.env.TMPDIR,
      HOME: home,
      SOAK_ROOT: root,
      SOAK_SAMPLE_MS: String(opts.sampleS * 1000),
      SOAK_METRICS_FILE: path.join(opts.out, 'app-metrics.jsonl'),
      SOAK_STAND_INS: standIns.env.CV_PROVIDER_STAND_INS,
      CLAUDE_CONFIG_DIR: standIns.env.CLAUDE_CONFIG_DIR,
    };
    const mainLog = path.join(opts.out, 'main.log');
    const logFd = fs.openSync(mainLog, 'a');
    appProc = spawn(exe, ['--use-mock-keychain', `--remote-debugging-port=${port}`], { env, stdio: ['ignore', logFd, logFd] });
    const appPid = appProc.pid;
    meta.appPid = appPid;
    let appExit = null;
    appProc.on('exit', (code, signal) => {
      appExit = { code, signal, at: new Date().toISOString() };
    });
    onClose('stop the app if it is still running', async () => {
      if (appExit) return;
      process.kill(appPid, 'SIGTERM');
      await waitFor('the app quits', () => appExit, { timeoutMs: QUIT_TIMEOUT_MS }).catch(() => process.kill(appPid, 'SIGKILL'));
    });
    say(`app started, pid ${appPid}`);

    const target = await findPage(port, (u) => u.includes('/dist/index.html'));
    const rendererLog = path.join(opts.out, 'renderer.log');
    const page = await connectPage(target.webSocketDebuggerUrl, {
      onEvent(method, params) {
        if (method === 'Runtime.exceptionThrown') fs.appendFileSync(rendererLog, `${redact(`[exception] ${params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text}`)}\n`);
        if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(params.type)) {
          fs.appendFileSync(rendererLog, `${redact(`[${params.type}] ${params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`)}\n`);
        }
      },
    });
    onClose('close the page connection', () => page.close());
    await page.send('Runtime.enable');
    await waitFor('the window loads', () => page.evaluate(() => !!window.electron?.invoke));
    await letAgentsWorkUnasked(page);

    const { userId, sessionSecret } = await passwordSession(user);
    const link = `conduit://auth/callback#user_id=${userId}&session=${encodeURIComponent(sessionSecret)}`;
    const second = spawn(exe, [link], { env, stdio: ['ignore', logFd, logFd] });
    await new Promise((resolve) => second.on('exit', resolve));
    // The copy did not open the sign-in page itself, so it asks before taking the hand-off.
    say('click Sign in in the question the copy shows');
    await waitFor('signed in', async () => {
      const s = await page.invoke('auth_get_state');
      return s?.isAuthenticated && s.profile;
    });
    say('signed in through the conduit:// hand-off (second launch of the copy)');

    const vaultPath = path.join(root, 'vaults', 'soak.conduit');
    fs.mkdirSync(path.dirname(vaultPath), { recursive: true });
    await page.invoke('vault_create', { filePath: vaultPath, masterPassword: VAULT_PASSWORD });
    const [{ id: vaultId }] = (await page.invoke('open_vaults_list')).vaults;
    await page.invoke('vault_trust_grant', { vaultId, password: VAULT_PASSWORD });
    const sshEntry = await page.invoke('entry_create', { vaultId, name: 'soak-ssh', entry_type: 'ssh', host: '127.0.0.1', port: ssh.port, username: 'soak', password: SSH_PASSWORD });
    const vncEntry = vnc ? await page.invoke('entry_create', { vaultId, name: 'soak-vnc', entry_type: 'vnc', host: vnc.host, port: vnc.port, password: VNC_PASSWORD }) : null;
    say('synced vault created and trusted; SSH and VNC entries saved');

    const webA = await page.invoke('web_session_create', { url: pages.a });
    await page.invoke('web_session_create_webview', { sessionId: webA, x: 300, y: 80, width: 900, height: 600 });
    const webB = await page.invoke('web_session_create', { url: pages.b });
    await page.invoke('web_session_create_webview', { sessionId: webB, x: 300, y: 80, width: 900, height: 600 });
    meta.sessions.push('web A (counter)', 'web B (navigated)');

    await page.evaluate(() => document.querySelector('[data-tabbar] [data-cv-tab="__chat__"]')?.click());
    await waitFor('the chat tab', () => page.evaluate(() => !!document.querySelector('[data-cv-chat-start-terminal]')));
    await page.evaluate(() => document.querySelector('[data-cv-chat-start-terminal]').click());
    const chatSession = await waitFor('the terminal chat runs', () => page.evaluate(() => document.querySelector('[data-cv-terminal-chat] [data-agent-session]')?.getAttribute('data-agent-session') ?? null));
    await waitFor('the Claude stand-in runs in the terminal', () => standIns.claude.state().log.some((e) => e.kind === 'terminal'));
    const chat = terminalChat(page, chatSession, standIns.claude);
    const probe = await chat.call('entry_list', {});
    if (probe.isError) throw new Error(`the terminal chat's first tool call failed: ${probe.text}`);
    meta.sessions.push('terminal chat (Claude stand-in, calls tools through the packaged agent helper)');
    say('terminal chat runs and reaches Conduit\'s tools');

    const agentLog = path.join(opts.out, 'agent.log');
    const agent = await connectAgent({ helper, home, socketPath, cwd: root, logFile: agentLog, name: 'soak-agent' });
    onClose('close the outside agent', () => agent.close());
    let vncId = null;
    if (vncEntry) {
      const opened = await agent.call('connection_open_entry', { entry_id: vncEntry.id });
      if (opened.isError) throw new Error(`VNC did not open: ${opened.text}`);
      vncId = opened.data?.id ?? opened.data?.session_id;
      meta.sessions.push('VNC (TigerVNC, opened by the agent from its entry)');
    }
    const shell = await agent.call('local_shell_create', {});
    const shellId = shell.data?.session_id;
    if (!shellId) throw new Error(`no local shell: ${shell.text}`);
    meta.sessions.push('local shell', 'SSH (recording server, opened and closed every 5 min)');
    meta.sessions.push('RDP: not run (no Windows host and no FreeRDP helper on this Mac)');

    process.kill(appPid, 'SIGUSR2');
    await waitFor('the window hides to the tray', () => fs.readFileSync(mainLog, 'utf8').includes('"what":"window hide","role":"main window"'));
    const stillOpen = await agent.call('entry_list', {});
    if (stillOpen.isError) throw new Error(`the trusted vault did not stay open with the window closed: ${stillOpen.text}`);
    meta.closedAt = new Date().toISOString();
    say('window closed to the tray; the trusted vault stays open; soak starts');
    if (opts.owner) {
      say('NOW, during the next minutes: 1) lock the screen (Control-Command-Q), wait 1 to 2 minutes, unlock.');
      say('2) Apple menu > Sleep, wait 1 to 2 minutes, wake the Mac. The run notices both; leave Terminal open.');
    }

    const sessions = { agent, webA, webB, pages, vncId, vnc, shellId, sshEntryId: sshEntry.id, ssh, chat };
    const tasks = soakTasks(sessions);
    const sampler = createSampler({ appPid, extraPids: () => [agent.pid].filter(Boolean) });
    // Control-C ends the soak early and still reopens, quits and cleans up; a second one stops at once.
    let stopAsked = false;
    process.on('SIGINT', () => {
      if (stopAsked) process.exit(130);
      stopAsked = true;
      say('stopping early: reopening, quitting and cleaning up (Control-C again to stop at once)');
    });
    const startedAt = Date.now();
    let nextSample = startedAt;
    const record = (r) => {
      const entry = { atS: Math.round((Date.now() - startedAt) / 1000), ...r };
      results.push(entry);
      if (!r.ok) say(`FAILED ${r.task}: ${r.detail}`);
    };
    await runTasks(tasks, {
      endAt: startedAt + opts.minutes * 60_000,
      record,
      stopped: () => stopAsked,
      onTick: () => {
        // Someone at the Mac may open the window (Dock icon, tray); the run notes it and closes it again.
        const shows = windowEvents(mainLog, appPid);
        if (shows.at(-1) === 'show') {
          meta.reclosed = (meta.reclosed ?? 0) + 1;
          say('the window was opened from outside the run; closing it again');
          process.kill(appPid, 'SIGUSR2');
        }
        if (Date.now() < nextSample) return;
        nextSample += opts.sampleS * 1000;
        const s = sampler();
        samples.push(s);
        fs.appendFileSync(path.join(opts.out, 'samples.jsonl'), `${JSON.stringify(s)}\n`);
        const total = Math.round(s.procs.reduce((t, p) => t + p.rssKb, 0) / 1024);
        const failed = results.filter((r) => !r.ok).length;
        say(`${Math.round((Date.now() - startedAt) / 60_000)} min: ${s.procs.length} processes, ${total} MB, ${results.length} task runs, ${failed} failed${s.sleptS ? `, slept ${s.sleptS} s` : ''}${s.locked ? ', screen locked' : ''}`);
        if (!s.appAlive) throw new Error('the app stopped running');
      },
    });
    meta.endedAt = new Date().toISOString();

    const reopen = spawn(exe, [], { env, stdio: ['ignore', logFd, logFd] });
    await new Promise((resolve) => reopen.on('exit', resolve));
    await waitFor('the window opens again', () => {
      const shows = fs.readFileSync(mainLog, 'utf8').split('"what":"window show","role":"main window"').length - 1;
      return shows >= 2;
    }, { timeoutMs: 20_000 });
    const text = await page.evaluate(() => document.body.innerText);
    const tabs = await page.evaluate(() => [...document.querySelectorAll('[data-tabbar] [data-cv-tab]')].map((t) => t.textContent.trim().slice(0, 40)));
    meta.reopened = { listsVault: text.includes('soak'), tabs };
    const shot = await page.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(opts.out, 'window-reopened.png'), Buffer.from(shot.data, 'base64'));
    say(`window opened again: ${JSON.stringify(meta.reopened)}`);

    const quitAsked = Date.now();
    process.kill(appPid, 'SIGTERM');
    await waitFor('the app quits', () => appExit, { timeoutMs: QUIT_TIMEOUT_MS }).catch(() => null);
    meta.quit = appExit ? { ms: Date.now() - quitAsked, ...appExit } : { ms: null, stuck: true };
    say(`quit: ${JSON.stringify(meta.quit)}`);
    exitCode = 0;
  } catch (err) {
    say(`STOPPED: ${err.stack ?? err.message}`);
  } finally {
    for (const { label, fn } of cleanups.reverse()) {
      try {
        await fn();
      } catch (err) {
        say(`cleanup "${label}" failed: ${err.message}`);
        exitCode = 1;
      }
    }
    if (root) {
      const left = (await pidsMentioning(root).catch(() => [])).map((p) => p.pid);
      for (const pid of left) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // Already gone.
        }
      }
      if (left.length) say(`killed ${left.length} leftover processes of this run: ${left.join(', ')}`);
    }
  }

  const appMetrics = readJsonLines(path.join(opts.out, 'app-metrics.jsonl'));
  const mainLog = path.join(opts.out, 'main.log');
  const lines = fs.existsSync(mainLog) ? fs.readFileSync(mainLog, 'utf8').split('\n') : [];
  const events = lines.filter((l) => l.startsWith('[soak] ')).map((l) => JSON.parse(l.slice(7))).filter((e) => e.pid === meta.appPid).map(({ at, what, ...rest }) => {
    const detail = Object.fromEntries(Object.entries(rest).filter(([key]) => key !== 'pid'));
    return { at, what, detail: Object.keys(detail).length ? JSON.stringify(detail) : '' };
  });
  const logLines = lines.filter((l) => ERROR_LINE.test(l) && !l.startsWith('[soak] '));
  const summary = summarize({ meta, samples, appMetrics, results, events, logLines });
  fs.writeFileSync(path.join(opts.out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  fs.writeFileSync(path.join(opts.out, 'summary.md'), toMarkdown(summary));
  fs.writeFileSync(path.join(opts.out, 'results.jsonl'), results.map((r) => JSON.stringify(r)).join('\n'));
  console.log(`\n${toMarkdown(summary)}`);
  say(`results: ${path.join(opts.out, 'summary.md')}${opts.keep && root ? `; app data kept in ${root}` : ''}`);
  const passed = exitCode === 0 && (opts.owner ? summary.owner.pass : summary.flags.length === 0);
  process.exit(passed ? 0 : 1);
}

/** 'show' and 'hide' of the main window by the app process, in order. */
function windowEvents(mainLog, appPid) {
  return fs.readFileSync(mainLog, 'utf8').split('\n')
    .filter((l) => l.startsWith('[soak] ') && l.includes(`"pid":${appPid},`) && l.includes('"role":"main window"') && /"what":"window (show|hide)"/.test(l))
    .map((l) => (l.includes('"what":"window show"') ? 'show' : 'hide'));
}

function readJsonLines(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

main();
