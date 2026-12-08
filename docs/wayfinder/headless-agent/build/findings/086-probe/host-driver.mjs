#!/usr/bin/env node
// PUSH SPIKE (throwaway): a real desktop host for the phone, run with the live harness of the
// integration checkout. Starts a pro test user and a host signed in to it, on the relay at
// ws://127.0.0.1:8097/v1/relay, and then takes commands as files dropped in <dir>/cmd:
//   qr        open Pair a remote and write the QR code's text to <dir>/qr.txt
//   confirm   wait for the host to show a code, say "Codes match", wait for paired, close the dialog
//   ask       an outside program's call asks at the host (Ask for changes); its id goes to state
//   answer    deny the newest waiting question at the host
//   stop      clean up and exit
// (more in host-commands.mjs)
// State (user, questions) goes to <dir>/state.json (mode 600). Usage: host-driver.mjs <dir>
import fs from 'node:fs';
import path from 'node:path';

const HARNESS = '/Users/chris/orca/workspaces/conduit-desktop/headless-remote/scripts/verify';
const { buildForRun, startVite } = await import(`${HARNESS}/lib/app.mjs`);
const { scenarioContext } = await import(`${HARNESS}/lib/context.mjs`);
const { createRunContext, freePort, installSignalHandlers } = await import(`${HARNESS}/lib/run-context.mjs`);
const { deleteTestUsers, ensureLocalAppwrite } = await import(`${HARNESS}/lib/backend.mjs`);
const { launchHost, showPairingCode, waitForPairPhase, answerAtHost, closePairDialog } = await import(`${HARNESS}/lib/pairing-flows.mjs`);
const { cancelSettings } = await import(`${HARNESS}/lib/settings-flows.mjs`);
const { pendingQuestions } = await import(`${HARNESS}/lib/approval-flows.mjs`);
const { connectExternalAgent } = await import(`${HARNESS}/lib/external-agents.mjs`);

const dir = process.argv[2];
if (!dir) throw new Error('usage: host-driver.mjs <dir>');
fs.mkdirSync(path.join(dir, 'cmd'), { recursive: true });
const log = (m) => console.log(`[driver ${new Date().toISOString()}] ${m}`);
const state = { questions: [] };
const save = () => fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(state, null, 2), { mode: 0o600 });

const run = createRunContext({ keep: false });
let stopping = false;
async function finish(code) {
  if (stopping) return;
  stopping = true;
  log('cleaning up');
  await closeScenario?.().catch((e) => log(`close failed: ${e.message}`));
  await run.runCleanup();
  process.exit(code);
}
let closeScenario = null;
installSignalHandlers(run, () => finish(1));
run.onCleanup('delete test users', deleteTestUsers);

await ensureLocalAppwrite(log);
const mainJs = await buildForRun(run);
const vite = await startVite(run, await freePort());
const scoped = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log, scenario: 'push-spike/host' });
closeScenario = scoped.close;
const ctx = scoped.ctx;

const relay = { url: 'ws://127.0.0.1:8097/v1/relay' };
// SPIKE_USER_FILE names a kept account ({id, email, password}) made by bring-up.sh, so the phone stays
// signed in across runs; without it a harness test user is made and removed at the end.
const user = process.env.SPIKE_USER_FILE ? JSON.parse(fs.readFileSync(process.env.SPIKE_USER_FILE, 'utf8')) : await ctx.createUser('pro');
state.user = { id: user.id, email: user.email, password: user.password };
save();
const device = await launchHost(ctx, 'spike-host', relay, user, { settings: { external_agent_mode: 'ask_for_changes' } });
const agent = await connectExternalAgent(ctx, device);
log(`host up for ${user.email}`);
state.ready = true;
save();

// Commands live in host-commands.mjs, loaded afresh for each one, so they can change while the host runs.
const env = { ctx, device, agent, state, dir, log, finish, harness: HARNESS };
async function runCommand(name) {
  const mod = await import(`./host-commands.mjs?t=${Date.now()}`);
  const command = mod.commands[name];
  if (!command) return log(`unknown command ${name}`);
  await command(env);
}

for (;;) {
  const files = fs.readdirSync(path.join(dir, 'cmd')).sort();
  for (const file of files) {
    const full = path.join(dir, 'cmd', file);
    const name = fs.readFileSync(full, 'utf8').trim();
    fs.rmSync(full);
    try {
      await runCommand(name);
    } catch (e) {
      log(`${name} failed: ${e.message}`);
    }
    save();
  }
  await new Promise((r) => setTimeout(r, 500));
}
