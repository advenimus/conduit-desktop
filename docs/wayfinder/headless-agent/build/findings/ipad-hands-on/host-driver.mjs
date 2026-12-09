#!/usr/bin/env node
// iPad hands-on tooling (not shipped): the desktop host for HandsOnLiveUITests in the iOS repo, run with
// the live harness of this worktree. Starts a pro test user and a real host on the relay at
// ws://127.0.0.1:$HANDS_ON_RELAY_PORT (default 8197)/v1/relay with an outside program connected, puts the host's pair dialog on this
// Mac's main screen for the iPad's camera, writes the handoff, then takes each step once the test (or
// run.sh) asks for it with a file in <dir>:
//   want-always-1  an always-ask question (a credential reveal); logs how it ends
//   want-always-2  a second one, which logs every change in its state for up to 10 minutes
//   want-push      a normal question, so the host sends a needs-you push through the server and APNs
//   stop           cleans up (test users deleted, host quit)
// Pairing needs no file: the driver confirms "Codes match" at the host when the phone has scanned the code.
// Every step logs a "[driver ...]" line. Usage: host-driver.mjs <dir>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../..');
const HARNESS = path.join(REPO, 'scripts/verify');
const { buildForRun, startVite } = await import(`${HARNESS}/lib/app.mjs`);
const { scenarioContext } = await import(`${HARNESS}/lib/context.mjs`);
const { createRunContext, freePort, installSignalHandlers } = await import(`${HARNESS}/lib/run-context.mjs`);
const { deleteTestUsers, ensureLocalAppwrite, rows } = await import(`${HARNESS}/lib/backend.mjs`);
const { launchHost, showPairingCode, pairDialogState, waitForPairPhase, answerAtHost, closePairDialog } = await import(`${HARNESS}/lib/pairing-flows.mjs`);
const { cancelSettings } = await import(`${HARNESS}/lib/settings-flows.mjs`);
const { pendingQuestions } = await import(`${HARNESS}/lib/approval-flows.mjs`);
const { connectExternalAgent } = await import(`${HARNESS}/lib/external-agents.mjs`);
const { clickText } = await import(`${HARNESS}/lib/ui.mjs`);
const jsqr = (await import('jsqr')).default;
const sharp = (await import('sharp')).default;

const [dir] = process.argv.slice(2);
if (!dir) throw new Error('usage: host-driver.mjs <dir>');
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const log = (m) => console.log(`[driver ${new Date().toISOString()}] ${m}`);
const file = (name) => path.join(dir, name);
const wanted = (name) => fs.existsSync(file(`want-${name}`));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CALL_TIMEOUT_MS = 3_600_000;
const WATCH_FIRST_MS = 30 * 60_000;
const WATCH_SECOND_MS = 10 * 60_000;
const WATCH_PUSH_MS = 30 * 60_000;
const WATCH_EVERY_MS = 2_000;
const BEAT_EVERY_MS = 60_000;
const PUSH_FAILURES = ['did not send a push', 'could not ask the server to push'];

const run = createRunContext({ keep: false });
let closeScenario = null;
let stopping = false;
async function finish(code) {
  if (stopping) return;
  stopping = true;
  log('cleaning up');
  await closeScenario?.().catch((e) => log(`close failed: ${e.message}`));
  await run.runCleanup();
  process.exit(code);
}
installSignalHandlers(run, () => finish(1));
run.onCleanup('delete test users', deleteTestUsers);

await ensureLocalAppwrite(log);
const mainJs = await buildForRun(run);
const vite = await startVite(run, await freePort());
const scoped = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log, scenario: 'ipad-hands-on/host' });
closeScenario = scoped.close;
const ctx = scoped.ctx;
const user = await ctx.createUser('pro');
// CV_QUIET=0 gives the host a real window; the harness's default keeps it invisible.
const device = await launchHost(ctx, 'hands-on', { url: `ws://127.0.0.1:${process.env.HANDS_ON_RELAY_PORT ?? '8197'}/v1/relay` }, user, {
  env: { CV_QUIET: '0' },
  settings: { external_agent_mode: 'ask_for_changes' },
});
const agent = await connectExternalAgent(ctx, device);
log(`host up for ${user.email}, outside program "${agent.name}" connected`);

const win = await device.app.browserWindow(device.page);

async function toTheFront() {
  const area = await device.app.evaluate(({ screen }) => screen.getPrimaryDisplay().workArea);
  await win.evaluate((w, a) => {
    if (w.isMinimized()) w.restore();
    w.setIgnoreMouseEvents(false);
    w.setOpacity(1);
    w.setBounds(a);
    w.setAlwaysOnTop(true, 'floating');
    w.show();
    w.focus();
    w.moveTop();
  }, area);
  await device.app.evaluate(({ app }) => app.focus({ steal: true }));
}

/** Zooms the page so the pair dialog fills most of the window: the QR code then reads from about 40 cm. */
async function fillTheWindow() {
  await win.evaluate((w) => w.webContents.setZoomFactor(1));
  const zoom = await device.page.evaluate(() => {
    const img = document.querySelector('img[data-cv-pairing-qr]');
    if (!img) return 1;
    let panel = img;
    for (let el = img.parentElement; el; el = el.parentElement) {
      const r = el.getBoundingClientRect();
      if (r.height >= innerHeight * 0.95 || r.width >= innerWidth * 0.95) break;
      panel = el;
    }
    const r = panel.getBoundingClientRect();
    return Math.max(1, Math.min((innerWidth * 0.9) / r.width, (innerHeight * 0.9) / r.height, 4));
  });
  await win.evaluate((w, z) => w.webContents.setZoomFactor(z), zoom);
  return zoom;
}

/** Takes the screen as a camera would see it and reads the QR code off it. */
async function codeOnScreen(expected) {
  const shot = file('screen-qr.png');
  try {
    execFileSync('screencapture', ['-x', shot]);
    const { data, info } = await sharp(shot).resize({ width: 2400, withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const found = jsqr(new Uint8ClampedArray(data), info.width, info.height)?.data ?? null;
    return found === expected ? 'visible' : found ? 'another code' : 'not readable';
  } catch (e) {
    return `not checked (${String(e.message).split('\n')[0]})`;
  }
}

let shownCode = null;
async function putCodeOnScreen(reason) {
  shownCode = await showPairingCode(device);
  await toTheFront();
  const zoom = await fillTheWindow();
  await sleep(1_000);
  log(`pairing: ${reason}; the QR code is on this Mac's main screen at zoom ${zoom.toFixed(2)}; read off the screen: ${await codeOnScreen(shownCode)} (${file('screen-qr.png')})`);
}

fs.writeFileSync(file('phone.env'), `TEST_RUNNER_CONDUIT_PUSH_EMAIL=${user.email}\nTEST_RUNNER_CONDUIT_PUSH_PASSWORD=${user.password}\n`, { mode: 0o600 });
fs.writeFileSync(file('handoff.json'), JSON.stringify({ email: user.email, password: user.password, signalDir: dir }), { mode: 0o600 });
await putCodeOnScreen('start');
log('handoff written');

let paired = false;
/** Keeps a fresh code on screen until the phone scans one, then confirms the codes at the host. */
async function pairing() {
  for (;;) {
    if (stopping) return;
    const state = await pairDialogState(device).catch(() => null);
    if (!state) {
      await putCodeOnScreen('the pair dialog was gone, shown again');
    } else if (state.phase === 'failed') {
      log(`pairing: the code ended (${state.text.trim().slice(0, 80)}); starting again`);
      await clickText(device, 'Start again', { exact: true });
      await waitForPairPhase(device, 'showing');
      await putCodeOnScreen('a fresh code');
    } else if (state.phase === 'comparing') {
      log(`pairing: the phone scanned the code; the host shows ${state.code}`);
      await answerAtHost(device, true);
      log('pairing: Codes match answered at the host');
      await waitForPairPhase(device, 'paired', { timeoutMs: 90_000 });
      await closePairDialog(device, 'Done');
      await cancelSettings(device);
      await win.evaluate((w) => {
        w.webContents.setZoomFactor(1);
        w.setAlwaysOnTop(false);
      });
      paired = true;
      const listed = await ctx.ui.invoke(device, 'remotes_list', {}).catch(() => null);
      log(`pairing: paired at the host; remote name: ${listed?.remotes?.map((r) => r.remoteName).join(', ') || 'not read'}`);
      log('pairing: whether the link holds an approval key shows with the first always-ask answer (the host cannot be asked directly)');
      const registered = await ctx.waitFor(async () => (await rows('pairing_push', { user_id: user.id })).length > 0, { timeoutMs: 60_000, label: 'the phone registers for pushes' }).then(() => true, () => false);
      log(`pairing: the phone has ${registered ? '' : 'NOT '}registered for pushes`);
      return;
    }
    await sleep(2_000);
  }
}
void pairing().catch((e) => log(`pairing failed: ${e.message}`));

const phoneAnswers = async () => {
  const items = (await ctx.ui.invoke(device, 'agent_activity_list', { limit: 100 }).catch(() => null))?.page?.items ?? [];
  return items.filter((r) => r.agent?.caller === 'remote' && r.tool === 'question.answer').map((r) => `${r.result}:${r.error_code ?? 'none'}:${r.approval}`);
};
const waiting = async (q) => (await pendingQuestions(device)).some((x) => x.request_id === q.request_id);

/** One shell-less, normal question or an always-ask reveal; resolves once the host shows it. */
async function ask(label, start) {
  const before = new Set((await pendingQuestions(device)).map((q) => q.request_id));
  const answers = (await phoneAnswers()).length;
  const ended = start().then(
    (r) => ({ isError: r.isError === true, text: JSON.stringify(r.content ?? '') }),
    (e) => ({ isError: true, text: String(e.message) }),
  );
  const q = await ctx.waitFor(async () => (await pendingQuestions(device)).find((x) => !before.has(x.request_id)) ?? null, { timeoutMs: 15_000, label: `${label}: the call asks` });
  log(`${label}: asking ${q.request_id} (${q.kind ?? 'question'})`);
  return { q, ended, answers };
}

/** Logs each change in a question's state: waiting, a phone answer's verdict, gone. */
async function watch(label, { q, ended, answers }, { capMs, secret }) {
  const until = Date.now() + capMs;
  let seen = answers;
  let lastBeat = Date.now();
  const report = async () => {
    const all = await phoneAnswers();
    for (const verdict of all.slice(0, Math.max(0, all.length - seen))) {
      const [result, code] = verdict.split(':');
      const meaning = result === 'ran' ? "the host took the phone's signed answer" : code === 'NOT_VERIFIED' ? 'the host refused it: not_verified' : 'the host refused it';
      log(`${label}: a phone answer reached the host: ${verdict} (${meaning})`);
    }
    seen = all.length;
    return all;
  };
  log(`${label}: still waiting`);
  while (!stopping && Date.now() < until) {
    await report();
    if (!(await waiting(q))) {
      const out = await Promise.race([ended, sleep(10_000).then(() => null)]);
      const all = await report();
      const agentSaid = !out ? 'has not heard yet' : out.isError ? `was told no (${out.text.slice(0, 120)})` : secret && out.text.includes(secret) ? 'got the value' : 'went on';
      log(`${label}: no longer waiting; the agent ${agentSaid}; phone answers so far: ${all.join(', ') || 'none'}`);
      return;
    }
    if (Date.now() - lastBeat >= BEAT_EVERY_MS) {
      log(`${label}: still waiting`);
      lastBeat = Date.now();
    }
    await sleep(WATCH_EVERY_MS);
  }
  if (!stopping) log(`${label}: still waiting when the watch ended`);
}

async function alwaysAsk(name, capMs) {
  const secret = `hands-on-${name}-not-a-secret`;
  const cred = await ctx.flows.addEntry(device, { name: `hands-on ${name} login`, entry_type: 'credential', host: null, port: null, username: 'admin', password: secret });
  const asked = await ask(name, () => agent.client.callTool({ name: 'credential_read', arguments: { credential_id: cred.id, reveal: true, purpose: `hands-on ${name}` } }, undefined, { timeout: CALL_TIMEOUT_MS }));
  if (asked.q.kind !== 'always_ask') log(`${name}: WARNING the question is "${asked.q.kind}", not always_ask`);
  void watch(name, asked, { capMs, secret });
}

async function normalQuestion() {
  const registered = (await rows('pairing_push', { user_id: user.id })).length;
  const asked = await ask('push', () => agent.client.callTool({ name: 'local_shell_create', arguments: {} }, undefined, { timeout: CALL_TIMEOUT_MS }));
  log(`push: the host asked the server to send a needs-you push (${registered} phone registration(s) on the server)`);
  void (async () => {
    await sleep(15_000);
    const mainLog = fs.existsSync(device.mainLog) ? fs.readFileSync(device.mainLog, 'utf8') : '';
    const failed = PUSH_FAILURES.filter((t) => mainLog.includes(t));
    log(`push: ${failed.length ? `the host reports a failed push (${failed.join(', ')})` : 'the host reports no push failure 15 s after asking'}`);
  })();
  void watch('push', asked, { capMs: WATCH_PUSH_MS });
}

const started = new Set();
const once = (name, fn) => {
  if (started.has(name) || !wanted(name)) return;
  started.add(name);
  log(`${name}: asked for`);
  fn().catch((e) => log(`${name} failed: ${e.message}`));
};

for (;;) {
  if (paired) {
    once('always-1', () => alwaysAsk('always-1', WATCH_FIRST_MS));
    once('always-2', () => alwaysAsk('always-2', WATCH_SECOND_MS));
    once('push', normalQuestion);
  }
  if (fs.existsSync(file('stop'))) {
    await finish(0);
  }
  await sleep(500);
}
