#!/usr/bin/env node
// 097 run tooling (not shipped): a real desktop host for PushLiveUITests in the iOS repo, run with the
// live harness of this worktree (the host needs the lookup lane and pushes). Starts a pro test user and
// a host on the relay at ws://127.0.0.1:8097/v1/relay, writes the handoff, then runs a fixed story:
//   1. once the phone paired (a simulator's test writes <dir>/paired; a phone registering for pushes
//      says it), an outside program asks; once the relay's lookups go quiet, the host answers it
//   2. 100 s later a second question, which the test answers with Once under the notification
//   3. 90 s after that, an always-ask question (a reveal), which only opens the chat
//   4. one more question for the locked phone's press and hold once <dir>/locked exists (a simulator's
//      test writes it and waits for <dir>/lock-sent; for a phone, phone-check.sh once the lock test
//      started), answered at the host once the locked look was done
//   On a simulator, 2 and 3 wait instead for the test to ask for them (<dir>/want-second and
//   <dir>/want-always), and each "answered" push waits for <dir>/want-<step>-answered; <dir>/<name>-sent
//   says a push went. A push that lands while a look is open goes into that look and never into
//   Notification Centre's list, so the test asks only while no look is open.
// On a simulator each push goes by simctl and Face ID matches while <dir>/face exists; on a phone the
// host's own pushes go through the local server and APNs, and the handoff is written as the
// TEST_RUNNER_ variables in <dir>/phone.env. Usage: host-driver.mjs <dir> [<simulator udid> | phone]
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
const { launchHost, showPairingCode, waitForPairPhase, answerAtHost, closePairDialog } = await import(`${HARNESS}/lib/pairing-flows.mjs`);
const { cancelSettings } = await import(`${HARNESS}/lib/settings-flows.mjs`);
const { pendingQuestions } = await import(`${HARNESS}/lib/approval-flows.mjs`);
const { connectExternalAgent } = await import(`${HARNESS}/lib/external-agents.mjs`);
const { apnsNotification } = await import(path.join(REPO, 'appwrite/src/api/push/notification.ts'));

const [dir, target = 'phone'] = process.argv.slice(2);
if (!dir) throw new Error('usage: host-driver.mjs <dir> [<simulator udid> | phone]');
const simulator = target === 'phone' ? null : target;
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const log = (m) => console.log(`[driver ${new Date().toISOString()}] ${m}`);
const file = (name) => path.join(dir, name);
const BUNDLE = 'com.conduitapp.ios';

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
const scoped = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log, scenario: '097/host' });
closeScenario = scoped.close;
const ctx = scoped.ctx;
const user = await ctx.createUser('pro');
const device = await launchHost(ctx, 'push-host', { url: 'ws://127.0.0.1:8097/v1/relay' }, user, { settings: { external_agent_mode: 'ask_for_changes' } });
const agent = await connectExternalAgent(ctx, device);
const qr = await showPairingCode(device);
fs.writeFileSync(file('phone.env'), `TEST_RUNNER_CONDUIT_PUSH_QR=${qr}\nTEST_RUNNER_CONDUIT_PUSH_EMAIL=${user.email}\nTEST_RUNNER_CONDUIT_PUSH_PASSWORD=${user.password}\n`, { mode: 0o600 });
fs.writeFileSync(file('handoff.json'), JSON.stringify({ qr, email: user.email, password: user.password, phoneCodeFile: file('phone-code'), faceFile: file('face'), signalDir: dir }), { mode: 0o600 });
log(`host up for ${user.email}; handoff written`);

function simPush(kind, requestId) {
  const hex = Buffer.from(qr.split(':')[1], 'base64url').subarray(16, 32).toString('hex');
  const host = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const { payload } = apnsNotification({ kind, hostId: host, requestId }, Math.floor(Date.now() / 1000));
  const out = file(`push-${kind}.json`);
  fs.writeFileSync(out, JSON.stringify(payload));
  try {
    execFileSync('xcrun', ['simctl', 'push', simulator, BUNDLE, out], { stdio: ['ignore', 'ignore', 'pipe'] });
    log(`simctl push ${kind}`);
  } catch (e) {
    log(`simctl push ${kind} failed: ${String(e.stderr ?? e.message).trim().split('\n').slice(-1)[0]}`);
  }
}

if (simulator) {
  try {
    execFileSync('xcrun', ['simctl', 'spawn', simulator, 'notifyutil', '-s', 'com.apple.BiometricKit.enrollmentChanged', '1']);
    execFileSync('xcrun', ['simctl', 'spawn', simulator, 'notifyutil', '-p', 'com.apple.BiometricKit.enrollmentChanged']);
  } catch (e) {
    log(`could not enrol Face ID on the simulator (is it booted?): ${e.message.split('\n')[0]}`);
  }
}
const done = new Set();
if (!simulator) {
  void (async () => {
    await waitForPairPhase(device, 'comparing', { timeoutMs: 900_000 });
    fs.writeFileSync(file('phone-code'), 'phone');
  })().catch((e) => log(`no code shown: ${e.message}`));
}
const phoneRegistered = async () => (await rows('pairing_push', { user_id: user.id })).length > 0;
// The test may press more than once before the look opens, so the first question is answered at the
// host only once the lookups have gone quiet for a while after the first.
const LOOKUPS_QUIET_MS = 15_000;
const lookups = { count: 0, changedAt: 0 };
const lookupsQuiet = () => {
  const count = fs.existsSync(file('relay.log')) ? fs.readFileSync(file('relay.log'), 'utf8').split('"role":"lookup"').length - 1 : 0;
  if (count !== lookups.count) Object.assign(lookups, { count, changedAt: Date.now() });
  return lookups.count > 0 && Date.now() - lookups.changedAt >= LOOKUPS_QUIET_MS;
};
/** After the first question: a second one for Once from the phone, then an always-ask one, then one for the locked phone. */
const NEXT_QUESTION_MS = 100_000;
const ALWAYS_ASK_AFTER_MS = 90_000;
/** A phone's test cannot reach this Mac's files, so there the next question goes on a timer. */
const due = (name, since, afterMs) => (simulator ? fs.existsSync(file(`want-${name}`)) : Date.now() - since >= afterMs);
const sent = (name) => simulator && fs.writeFileSync(file(`${name}-sent`), '');
const answeredPushes = new Map();
const pushAnswered = (name, q) => simulator && answeredPushes.set(name, q.request_id);
function sendWantedPushes() {
  for (const [name, requestId] of answeredPushes) {
    if (!fs.existsSync(file(`want-${name}`))) continue;
    simPush('answered', requestId);
    sent(name);
    answeredPushes.delete(name);
  }
}
const step = { first: null, firstAnsweredAt: 0, second: null, secondAnsweredAt: 0, always: null, alwaysAt: 0 };

async function ask(call) {
  const before = new Set((await pendingQuestions(device)).map((q) => q.request_id));
  call().catch(() => {});
  const q = await ctx.waitFor(async () => (await pendingQuestions(device)).find((x) => !before.has(x.request_id)) ?? null, { timeoutMs: 15_000, label: 'the call asks' });
  log(`asking ${q.request_id} (${q.kind ?? 'question'})`);
  if (simulator) simPush('needs', q.request_id);
  return q;
}
const shell = () => agent.client.callTool({ name: 'local_shell_create', arguments: {} }, undefined, { timeout: 3_600_000 });
const waiting = async (q) => (await pendingQuestions(device)).some((x) => x.request_id === q.request_id);

for (;;) {
  if (!simulator && !fs.existsSync(file('paired')) && done.has('code') && (await phoneRegistered())) fs.writeFileSync(file('paired'), '');
  if (simulator && fs.existsSync(file('face'))) {
    try {
      execFileSync('xcrun', ['simctl', 'spawn', simulator, 'notifyutil', '-p', 'com.apple.BiometricKit_Sim.pearl.match']);
    } catch {}
  }
  if (!done.has('code') && fs.existsSync(file('phone-code'))) {
    done.add('code');
    await waitForPairPhase(device, 'comparing', { timeoutMs: 120_000 });
    await answerAtHost(device, true);
    await waitForPairPhase(device, 'paired', { timeoutMs: 60_000 });
    await closePairDialog(device, 'Done');
    await cancelSettings(device);
    log('paired at the host');
  }
  if (!step.first && fs.existsSync(file('paired'))) step.first = await ask(shell);
  if (step.first && !step.firstAnsweredAt && lookupsQuiet()) {
    await ctx.ui.invoke(device, 'approval_respond', { request_id: step.first.request_id, choice: 'deny' });
    step.firstAnsweredAt = Date.now();
    log('answered the first question at the host');
    pushAnswered('first-answered', step.first);
  }
  if (step.firstAnsweredAt && !step.second && due('second', step.firstAnsweredAt, NEXT_QUESTION_MS)) {
    step.second = await ask(shell);
    sent('second');
  }
  if (step.second && !step.secondAnsweredAt && !(await waiting(step.second))) {
    step.secondAnsweredAt = Date.now();
    const items = (await ctx.ui.invoke(device, 'agent_activity_list', { limit: 100 }).catch(() => null))?.page?.items ?? [];
    const fromPhone = items.filter((r) => r.tool === 'question.answer').map((r) => `${r.result}:${r.approval}`);
    log(`the second question was answered from the phone (action log: ${fromPhone.join(', ') || 'none read'})`);
    pushAnswered('second-answered', step.second);
  }
  if (step.secondAnsweredAt && !step.always && due('always', step.secondAnsweredAt, ALWAYS_ASK_AFTER_MS)) {
    const cred = await ctx.flows.addEntry(device, { name: 'push 097 login', entry_type: 'credential', host: null, port: null, username: 'admin', password: 'push-097-not-a-secret' });
    step.always = await ask(() => agent.callToolRaw('credential_read', { credential_id: cred.id, reveal: true, purpose: 'push 097 always-ask' }));
    step.alwaysAt = Date.now();
    sent('always');
  }
  const lockDue = fs.existsSync(file('locked')) && (simulator || step.alwaysAt);
  if (lockDue && !step.lock) {
    step.lock = await ask(shell);
    sent('lock');
    lookupsQuiet();
    step.lookupsAtLock = lookups.count;
  }
  if (step.lock && !step.lockAnswered && lookupsQuiet() && lookups.count > step.lookupsAtLock) {
    step.lockAnswered = true;
    await ctx.ui.invoke(device, 'approval_respond', { request_id: step.lock.request_id, choice: 'deny' });
    log('answered the locked phone\'s question at the host');
    pushAnswered('lock-answered', step.lock);
  }
  sendWantedPushes();
  if (fs.existsSync(file('stop'))) await finish(0);
  await new Promise((r) => setTimeout(r, 500));
}
