#!/usr/bin/env node
// 097 run tooling (not shipped): a real desktop host for PushLiveUITests in the iOS repo, run with the
// live harness of this worktree (the host needs the lookup lane and pushes). Starts a pro test user and
// a host on the relay at ws://127.0.0.1:8097/v1/relay, writes the handoff the test reads, then follows
// the test's signal files in <dir>:
//   paired  -> an outside program asks at the host; on a simulator, a "needs" push goes by simctl
//   looked  -> the question is answered at the host; on a simulator, an "answered" push goes by simctl
// On a phone the host's own pushes go through the local server and APNs. While <dir>/face exists the
// simulator's Face ID matches. Usage: host-driver.mjs <dir> [<simulator udid> | phone]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../..');
const HARNESS = path.join(REPO, 'scripts/verify');
const { buildForRun, startVite } = await import(`${HARNESS}/lib/app.mjs`);
const { scenarioContext } = await import(`${HARNESS}/lib/context.mjs`);
const { createRunContext, freePort, installSignalHandlers } = await import(`${HARNESS}/lib/run-context.mjs`);
const { deleteTestUsers, ensureLocalAppwrite } = await import(`${HARNESS}/lib/backend.mjs`);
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
let asked = null;
for (;;) {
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
  if (!done.has('paired') && fs.existsSync(file('paired'))) {
    done.add('paired');
    const before = new Set((await pendingQuestions(device)).map((q) => q.request_id));
    agent.client.callTool({ name: 'local_shell_create', arguments: {} }, undefined, { timeout: 3_600_000 }).catch(() => {});
    asked = await ctx.waitFor(async () => (await pendingQuestions(device)).find((q) => !before.has(q.request_id)) ?? null, { timeoutMs: 15_000, label: 'the call asks' });
    log(`asking ${asked.request_id}`);
    if (simulator) simPush('needs', asked.request_id);
  }
  if (!done.has('looked') && fs.existsSync(file('looked')) && asked) {
    done.add('looked');
    await ctx.ui.invoke(device, 'approval_respond', { request_id: asked.request_id, choice: 'deny' });
    log('answered at the host');
    if (simulator) simPush('answered', asked.request_id);
  }
  if (fs.existsSync(file('stop'))) await finish(0);
  await new Promise((r) => setTimeout(r, 500));
}
