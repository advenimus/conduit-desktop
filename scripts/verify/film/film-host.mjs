#!/usr/bin/env node
// The desktop host of the 1.0 launch film: a signed-in dark Conduit at 1440x900 and scale 2 on the local
// Appwrite, with a real relay for the phone, the Acme demo vault, web-01 on the film's SSH host and the
// film's Claude stand-in. It then runs scene files dropped into <dir>/scenes/ (each exports
// `default async (t) => result`), one at a time, writing <name>.done or <name>.failed, until <dir>/stop.
// Usage: node scripts/verify/film/film-host.mjs <dir>
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildForRun, startVite } from '../lib/app.mjs';
import { scenarioContext } from '../lib/context.mjs';
import { createRunContext, freePort, installSignalHandlers } from '../lib/run-context.mjs';
import { adminClient, deleteTestUsers, ensureLocalAppwrite } from '../lib/backend.mjs';
import * as pairing from '../lib/pairing-flows.mjs';
import { createVault, refreshEntries, signIn, waitForScreen } from '../lib/flows.mjs';
import { launchInMode } from '../lib/restyle-flows.mjs';
import { ACME, VAULT_PASSWORD, vaultPath, withStores } from '../lib/restyle-data.mjs';
import { fillPromo } from '../lib/promo-data.mjs';
import { invoke, mainEval, sleep, waitFor } from '../lib/ui.mjs';
import { startFilmSsh } from './film-ssh.mjs';
import { writeFilmTapes } from './film-tapes.mjs';

export const WIDTH = 1440;
export const HEIGHT = 900;
export const SCALE = 2;
export const HOSTNAME = "Alex's MacBook Pro";
const PERSON = { name: 'Alex Rivera', email: 'alex.rivera@acme.example' };

const dir = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('usage: film-host.mjs <dir>');
fs.mkdirSync(path.join(dir, 'scenes'), { recursive: true, mode: 0o700 });
const log = (m) => console.log(`[film ${new Date().toISOString().slice(11, 19)}] ${m}`);
const file = (name) => path.join(dir, name);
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
process.on('uncaughtException', (e) => { log(`failed: ${e.stack ?? e.message}`); void finish(1); });
process.on('unhandledRejection', (e) => { log(`failed: ${e?.stack ?? e}`); void finish(1); });
run.onCleanup('delete test users', deleteTestUsers);

async function sizeWindow(d) {
  await mainEval(d, ({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && !w.webContents.getURL().includes('.html'));
    win.setMinimumSize(size.w, size.h);
    win.setContentSize(size.w, size.h);
    win.center();
    return true;
  }, { w: WIDTH, h: HEIGHT }, { label: 'size the window' });
  await d.page.addStyleTag({ content: '*::-webkit-scrollbar { display: none !important; }' });
  await waitFor(async () => {
    const dims = await d.page.evaluate(() => [window.innerWidth, window.innerHeight, window.devicePixelRatio]);
    return dims[0] === WIDTH && dims[1] === HEIGHT && dims[2] === SCALE;
  }, { timeoutMs: 15_000, label: `${WIDTH}x${HEIGHT} at scale ${SCALE}` });
}

try {
  await ensureLocalAppwrite(log);
  const mainJs = await buildForRun(run);
  const vite = await startVite(run, await freePort());
  const scoped = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log, scenario: 'film/host' });
  closeScenario = scoped.close;
  const ctx = scoped.ctx;
  // FILM_RELAY_URL: a relay the phone's notification extensions reach too (the local stack's /v1/relay).
  const relay = process.env.FILM_RELAY_URL ? { url: process.env.FILM_RELAY_URL } : await pairing.startScenarioRelay(ctx);

  const user = await ctx.createUser('pro');
  const { Users } = await import('node-appwrite');
  const users = new Users(adminClient());
  await users.updateName({ userId: user.id, name: PERSON.name });
  await users.updateEmail({ userId: user.id, email: PERSON.email });
  // A changed email counts as unconfirmed again.
  await users.updateEmailVerification({ userId: user.id, emailVerification: true });
  await ctx.updateRows('user_profiles', { display_name: PERSON.name }, { id: user.id });
  user.email = PERSON.email;
  log(`user ${PERSON.name} <${PERSON.email}>`);

  const tapes = writeFilmTapes(path.join(run.runDir, 'film-tapes'));
  const standIns = ctx.providerStandIns({ claude: [tapes.runbook, tapes.patches, tapes.main] });
  const web01 = await startFilmSsh(run);

  const d = await launchInMode(ctx, 'film', 'dark', {
    args: [`--force-device-scale-factor=${SCALE}`],
    env: { ...standIns.env, CONDUIT_DEV_RELAY_URL: relay.url, CV_HOSTNAME: HOSTNAME },
  });
  await sizeWindow(d);
  await waitForScreen(d, 'auth');
  await signIn(d, user);
  await createVault(d, vaultPath(d, ACME), VAULT_PASSWORD);
  await waitForScreen(d, 'main');
  const { ids, folders } = await fillPromo(d);
  web01.trustOn(d);
  await invoke(d, 'entry_update', { id: ids.web, host: '127.0.0.1', port: web01.port, ...web01.login });
  await refreshEntries(d);
  fs.writeFileSync(path.join(standIns.dir, 'film-vars.json'), JSON.stringify({ web01: ids.web }));
  log(`host ready: web-01 ${ids.web} on :${web01.port}`);

  const t = { ctx, d, run, relay, user, ids, folders, standIns, web01, dir, file, writeWhole, log, pairing, sleep, invoke, mainEval, withStores, waitFor, SCALE, WIDTH, HEIGHT };
  const { email } = user;
  writeWhole('ready', JSON.stringify({ email, secret: user.password, relay: relay.url }));
  const done = new Set();
  for (;;) {
    if (fs.existsSync(file('stop'))) await finish(0);
    const scenes = fs.readdirSync(path.join(dir, 'scenes')).filter((f) => f.endsWith('.mjs') && !done.has(f)).sort();
    for (const scene of scenes) {
      done.add(scene);
      const base = path.join(dir, 'scenes', scene.replace(/\.mjs$/, ''));
      log(`scene ${scene}`);
      try {
        const mod = await import(`${pathToFileURL(path.join(dir, 'scenes', scene)).href}?${Date.now()}`);
        const result = await mod.default(t);
        fs.writeFileSync(`${base}.done`, JSON.stringify(result ?? null, null, 2));
        log(`scene ${scene} done`);
      } catch (e) {
        fs.writeFileSync(`${base}.failed`, String(e?.stack ?? e));
        log(`scene ${scene} failed: ${e?.message ?? e}`);
      }
    }
    await sleep(400);
  }
} catch (e) {
  log(`failed: ${e.stack ?? e.message}`);
  await finish(1);
}
