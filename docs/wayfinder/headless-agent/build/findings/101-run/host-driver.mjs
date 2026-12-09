#!/usr/bin/env node
// 101 run tooling (not shipped): the desktop hosts behind the iOS live UI tests on a simulator, run with
// the live harness of this checkout. Starts a relay on a free loopback port, the test users and the
// host(s) the named story needs, writes the handoff the test reads to <dir>/handoff.json, then follows
// the test through files in <dir>:
//   phone-code   the phone's six digits: the host compares them with its own and confirms the pairing
//                (one host at a time; once the first is paired the second host's code goes to qr-b)
//   face         while it exists the simulator's Face ID matches
//   step         a step name the test writes; the story acts on each new one
//   phone-done   the test finished its part; the story checks the host
//   stop         end and clean up (run-suite.sh writes it once xcodebuild ends)
// Stories, one per test class: pairing, approval, chats, rewind, states, columns (push has its own
// driver in ../097-run). Usage: host-driver.mjs <story> <dir> <simulator udid>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stories } from './stories.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../..');
const HARNESS = path.join(REPO, 'scripts/verify');
const { buildForRun, startVite } = await import(`${HARNESS}/lib/app.mjs`);
const { scenarioContext } = await import(`${HARNESS}/lib/context.mjs`);
const { createRunContext, freePort, installSignalHandlers } = await import(`${HARNESS}/lib/run-context.mjs`);
const { deleteTestUsers, ensureLocalAppwrite } = await import(`${HARNESS}/lib/backend.mjs`);
const pairing = await import(`${HARNESS}/lib/pairing-flows.mjs`);
const { cancelSettings } = await import(`${HARNESS}/lib/settings-flows.mjs`);

const [storyName, dir, simulator] = process.argv.slice(2);
const story = stories[storyName];
if (!story || !dir || !simulator) throw new Error(`usage: host-driver.mjs <${Object.keys(stories).join('|')}> <dir> <simulator udid>`);
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const log = (m) => console.log(`[driver ${new Date().toISOString()}] ${m}`);
const file = (name) => path.join(dir, name);
/** Written whole, so a test polling for the file never reads half of it. */
const writeWhole = (name, text) => {
  fs.writeFileSync(`${file(name)}.part`, text, { mode: 0o600 });
  fs.renameSync(`${file(name)}.part`, file(name));
};

const run = createRunContext({ keep: false });
let closeScenario = null;
let stopping = false;
async function finish(code) {
  if (stopping) return;
  stopping = true;
  log(`cleaning up (exit ${code})`);
  await closeScenario?.().catch((e) => log(`close failed: ${e.message}`));
  await run.runCleanup();
  process.exit(code);
}
installSignalHandlers(run, () => finish(1));
// A story's late callback that throws must still stop the relay and the hosts, not leave them running.
process.on('uncaughtException', (e) => { log(`driver failed: ${e.stack ?? e.message}`); void finish(1); });
process.on('unhandledRejection', (e) => { log(`driver failed: ${e?.stack ?? e}`); void finish(1); });
run.onCleanup('delete test users', deleteTestUsers);

function simctl(...args) {
  execFileSync('xcrun', ['simctl', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
}

try {
  await ensureLocalAppwrite(log);
  const mainJs = await buildForRun(run);
  const vite = await startVite(run, await freePort());
  const scoped = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log, scenario: `101/${storyName}` });
  closeScenario = scoped.close;
  const ctx = scoped.ctx;
  const relay = await pairing.startScenarioRelay(ctx);
  const tools = { ctx, relay, log, file, writeWhole, pairing, cancelSettings };
  const plan = await story(tools);

  simctl('spawn', simulator, 'notifyutil', '-s', 'com.apple.BiometricKit.enrollmentChanged', '1');
  simctl('spawn', simulator, 'notifyutil', '-p', 'com.apple.BiometricKit.enrollmentChanged');

  const toPair = [...plan.hosts];
  const firstQr = await pairing.showPairingCode(toPair[0]);
  const handoff = {
    ...plan.handoff,
    ...(toPair.length > 1 ? { qrA: firstQr, qrBFile: file('qr-b') } : { qr: firstQr }),
    relay: relay.url,
    phoneCodeFile: file('phone-code'),
    faceFile: file('face'),
    stepFile: file('step'),
    doneFile: file('phone-done'),
  };
  writeWhole('handoff.json', JSON.stringify(handoff));
  log(`handoff written; ${toPair.length} host(s) to pair; story ${storyName}`);

  /** Confirms at the host only when its code is the one the phone shows. */
  async function confirmAtHost(device) {
    const phoneCode = fs.readFileSync(file('phone-code'), 'utf8').replace(/\D/g, '');
    fs.rmSync(file('phone-code'));
    const shown = await pairing.waitForPairPhase(device, 'comparing', { timeoutMs: 120_000 });
    const hostCode = (shown.code ?? '').replace(/\D/g, '');
    const same = hostCode.length === 6 && hostCode === phoneCode;
    await pairing.answerAtHost(device, same);
    if (!same) throw new Error(`${device.name}: the phone shows ${phoneCode} but the host shows ${hostCode}; answered They differ`);
    await pairing.waitForPairPhase(device, 'paired', { timeoutMs: 60_000 });
    await pairing.closePairDialog(device, 'Done');
    await cancelSettings(device);
    log(`${device.name}: codes match (${hostCode}); paired at the host`);
  }

  let paired = 0;
  let lastStep = null;
  let doneSeen = false;
  for (;;) {
    if (fs.existsSync(file('face'))) {
      try {
        simctl('spawn', simulator, 'notifyutil', '-p', 'com.apple.BiometricKit_Sim.pearl.match');
      } catch {}
    }
    if (paired < toPair.length && fs.existsSync(file('phone-code'))) {
      await confirmAtHost(toPair[paired]);
      paired += 1;
      await plan.onPaired?.(paired);
      if (paired < toPair.length) {
        writeWhole('qr-b', await pairing.showPairingCode(toPair[paired]));
        log(`${toPair[paired].name}: its code is in qr-b`);
      }
    }
    const step = fs.existsSync(file('step')) ? fs.readFileSync(file('step'), 'utf8').trim() : null;
    if (step && step !== lastStep) {
      lastStep = step;
      log(`the test says ${step}`);
      await plan.onStep?.(step);
    }
    if (!doneSeen && fs.existsSync(file('phone-done'))) {
      doneSeen = true;
      await plan.onDone?.();
    }
    if (fs.existsSync(file('stop'))) {
      await plan.onStop?.();
      await finish(0);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
} catch (e) {
  log(`driver failed: ${e.stack ?? e.message}`);
  await finish(1);
}
