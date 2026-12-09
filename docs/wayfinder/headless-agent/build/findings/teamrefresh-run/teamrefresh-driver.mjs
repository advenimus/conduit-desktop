#!/usr/bin/env node
// Run tooling (not shipped): a desktop with a team vault, for TeamLiveRefreshLiveUITests in the iOS repo.
// Runs the live harness of the integration checkout against the local Appwrite and takes turns with the
// phone through files in <dir>. While the phone has the vault open the desktop renames an entry, adds one
// and deletes one; then, with the phone's app in the background, it renames the entry again. Checks that
// a note the phone writes afterwards is on the server and the desktop, and that the desktop's own rename
// was not undone by the phone.
// Usage: teamrefresh-driver.mjs <dir>
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.CONDUIT_DESKTOP_DIR ?? '/Users/chris/orca/workspaces/conduit-desktop/headless-remote';
const HARNESS = path.join(REPO, 'scripts/verify');
const { buildForRun, startVite } = await import(`${HARNESS}/lib/app.mjs`);
const { scenarioContext } = await import(`${HARNESS}/lib/context.mjs`);
const { createRunContext, freePort, installSignalHandlers } = await import(`${HARNESS}/lib/run-context.mjs`);
const { deleteTestUsers, ensureLocalAppwrite } = await import(`${HARNESS}/lib/backend.mjs`);
const { createTeamVault, ensureIdentityKey } = await import(`${HARNESS}/lib/team.mjs`);
const { openTeamVaultInUi } = await import(`${HARNESS}/lib/team-flows.mjs`);
const { waitForEntry } = await import(`${HARNESS}/lib/sync-flows.mjs`);

const [dir] = process.argv.slice(2);
if (!dir) throw new Error('usage: teamrefresh-driver.mjs <dir>');
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const log = (m) => console.log(`[driver ${new Date().toISOString()}] ${m}`);
const file = (name) => path.join(dir, name);
const CONVERGE_MS = 90_000;
const PHONE_MS = 900_000;
const NOTE = ' phone note';

const checks = [];
function record(ok, what, detail) {
  checks.push({ ok, what, ...(detail === undefined ? {} : { detail }) });
  fs.writeFileSync(file('checks.json'), JSON.stringify(checks, null, 2));
  log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`);
  if (!ok) throw new Error(`check failed: ${what}`);
}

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
const scoped = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log, scenario: 'ios-team-refresh' });
closeScenario = scoped.close;
const ctx = scoped.ctx;
const { flows } = ctx;

async function phone(step) {
  log(`waiting for the phone: ${step}`);
  await ctx.waitFor(() => fs.existsSync(file(`phone-${step}`)) || fs.existsSync(file('stop')) || null, { timeoutMs: PHONE_MS, intervalMs: 500, label: `phone step ${step}` });
  if (!fs.existsSync(file(`phone-${step}`))) throw new Error(`the phone test ended before ${step}`);
}
const answer = (step) => fs.writeFileSync(file(step), '');
const serverRow = async (vaultId, id) =>
  (await ctx.rows('vault_entries', { vault_id: vaultId, id }, { columns: 'id, name, notes, deleted_at' }))[0] ?? null;

const user = await ctx.createUser('team');
const team = await ctx.createTeam(user);
const desk = await ctx.launchDevice('tr-desk');
await flows.signIn(desk, user);

try {
  const key = await ensureIdentityKey(desk);
  const tv = await createTeamVault(desk, team, `Refresh team ${run.shortId}`);
  await openTeamVaultInUi(desk, tv);
  const rename = await flows.addEntry(desk, { name: 'TR rename me', host: '10.41.0.1', port: 22 });
  const removed = await flows.addEntry(desk, { name: 'TR remove me', host: '10.41.0.2', port: 22 });
  await ctx.waitFor(async () => ((await serverRow(tv.id, rename.id)) && (await serverRow(tv.id, removed.id)) ? true : null), { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: 'the team rows on the server' });
  record(true, 'the desktop\'s two team entries are on the server');

  const names = { renameFrom: rename.name, renameTo: 'TR renamed live', added: 'TR added live', removed: removed.name, backgroundTo: 'TR renamed in background', phoneNote: NOTE };
  fs.writeFileSync(file('handoff.json'), JSON.stringify({
    email: user.email, password: user.password, vaultName: tv.name, passphrase: key.recoveryPassphrase, signalDir: dir, ...names,
  }), { mode: 0o600 });
  answer('desk-ready');

  await phone('opened');
  await flows.updateEntry(desk, rename.id, { name: names.renameTo });
  const added = await flows.addEntry(desk, { name: names.added, host: '10.41.0.3', port: 22 });
  await flows.deleteEntry(desk, removed.id);
  await ctx.waitFor(async () => {
    const [a, b, c] = [await serverRow(tv.id, rename.id), await serverRow(tv.id, added.id), await serverRow(tv.id, removed.id)];
    return a?.name === names.renameTo && b && c?.deleted_at ? true : null;
  }, { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: 'the desktop\'s live changes on the server' });
  record(true, 'the desktop renamed, added and deleted an entry on the server while the phone had the vault open');

  await phone('seen-live');
  await phone('backgrounded');
  await new Promise((r) => setTimeout(r, 4_000));
  await flows.updateEntry(desk, rename.id, { name: names.backgroundTo });
  await ctx.waitFor(async () => ((await serverRow(tv.id, rename.id))?.name === names.backgroundTo ? true : null), { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: 'the background rename on the server' });
  record(true, 'the desktop renamed an entry on the server while the phone\'s app was in the background');
  answer('desk-changed-in-background');

  await phone('seen-background');
  await phone('edited');
  const row = await ctx.waitFor(async () => {
    const r = await serverRow(tv.id, added.id);
    return r?.notes?.includes(NOTE.trim()) ? r : null;
  }, { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: 'the phone\'s note on the server' });
  record(true, 'the phone\'s note on the added entry reached the server', { name: row.name });
  const onDesk = await waitForEntry(desk, added.id, (x) => x?.notes?.includes(NOTE.trim()), { timeoutMs: CONVERGE_MS, label: 'the phone\'s note' });
  record(onDesk.name === names.added, 'the desktop has the phone\'s note and the entry name unchanged', { name: onDesk.name });
  const renamed = await serverRow(tv.id, rename.id);
  record(renamed.name === names.backgroundTo, 'the phone did not undo the desktop\'s rename', { name: renamed.name });
  answer('desk-done');
  log('all desktop checks passed');
  await ctx.waitFor(() => fs.existsSync(file('stop')) || null, { timeoutMs: PHONE_MS, intervalMs: 500, label: 'stop' }).catch(() => {});
  await finish(0);
} catch (err) {
  log(`desktop side failed: ${err.stack ?? err.message}`);
  fs.writeFileSync(file('desk-failed'), String(err.message).slice(0, 500));
  await ctx.shot(desk, 'FAIL').catch(() => {});
  await finish(1);
}
