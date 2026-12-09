#!/usr/bin/env node
// Run tooling (not shipped): a desktop with a team vault holding a credential, an entry linked to it, a
// second entry and a folder with an entry and a subfolder, for TeamCredentialLinkLiveUITests in the iOS
// repo. Modeled on ../028-run/host-driver.mjs: runs the live harness of the integration checkout against
// the local Appwrite and takes turns with the phone through files in <dir>. Checks that phone edits keep
// the desktop's links (also one made after the phone opened the vault), and that a folder deleted on the
// phone leaves its entry and subfolder at the root on the server and the desktop.
// Usage: teamlink-driver.mjs <dir>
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
const { createFolder, listFolders } = await import(`${HARNESS}/lib/copy-flows.mjs`);

const [dir] = process.argv.slice(2);
if (!dir) throw new Error('usage: teamlink-driver.mjs <dir>');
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
const scoped = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log, scenario: 'ios-team-link' });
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
  (await ctx.rows('vault_entries', { vault_id: vaultId, id }, { columns: 'id, name, notes, credential_id, folder_id, deleted_at' }))[0] ?? null;
const serverFolder = async (vaultId, id) =>
  (await ctx.rows('vault_folders', { vault_id: vaultId, id }, { columns: 'id, name, parent_id, deleted_at' }))[0] ?? null;

const user = await ctx.createUser('team');
const team = await ctx.createTeam(user);
const desk = await ctx.launchDevice('tl-desk');
await flows.signIn(desk, user);

try {
  const key = await ensureIdentityKey(desk);
  const tv = await createTeamVault(desk, team, `Link team ${run.shortId}`);
  await openTeamVaultInUi(desk, tv);
  const cred = await flows.addEntry(desk, { name: 'TL admin login', entry_type: 'credential', host: null, port: null, username: 'tl-admin', password: 'tl-cred-pw' });
  const linked = await flows.addEntry(desk, { name: 'TL linked', host: '10.31.0.1', port: 22, credential_id: cred.id });
  const later = await flows.addEntry(desk, { name: 'TL linked later', host: '10.31.0.2', port: 22 });
  const folder = await createFolder(desk, 'TL folder');
  const sub = await createFolder(desk, 'TL subfolder', folder.id);
  const inFolder = await flows.addEntry(desk, { name: 'TL in folder', host: '10.31.0.3', port: 22, folder_id: folder.id });
  await ctx.waitFor(async () => ((await serverRow(tv.id, linked.id))?.credential_id === cred.id && (await serverRow(tv.id, later.id)) && (await serverRow(tv.id, inFolder.id))?.folder_id === folder.id && (await serverFolder(tv.id, sub.id))?.parent_id === folder.id ? true : null), { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: 'the team rows on the server' });
  record(true, 'the desktop\'s credential, linked entry, unlinked entry and folder with an entry and a subfolder are on the server');

  fs.writeFileSync(file('handoff.json'), JSON.stringify({
    email: user.email, password: user.password, vaultName: tv.name, passphrase: key.recoveryPassphrase,
    credential: cred.name, linked: linked.name, linkedLater: later.name, phoneNote: NOTE, folder: folder.name, signalDir: dir,
  }), { mode: 0o600 });
  answer('desk-ready');

  await phone('seen-link');
  await flows.updateEntry(desk, later.id, { credential_id: cred.id });
  await ctx.waitFor(async () => ((await serverRow(tv.id, later.id))?.credential_id === cred.id ? true : null), { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: 'the later link on the server' });
  record(true, 'after the phone read the vault, the desktop linked the second entry on the server');
  answer('desk-linked-later');

  await phone('edited');
  for (const e of [linked, later]) {
    const row = await ctx.waitFor(async () => {
      const r = await serverRow(tv.id, e.id);
      return r?.notes?.includes(NOTE.trim()) ? r : null;
    }, { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: `the phone's edit of ${e.name} on the server` });
    record(row.credential_id === cred.id, `the phone's edit of ${e.name} kept its link on the server`, { credential_id: row.credential_id });
    const onDesk = await waitForEntry(desk, e.id, (x) => x?.notes?.includes(NOTE.trim()), { timeoutMs: CONVERGE_MS, label: `the phone's edit of ${e.name}` });
    record(onDesk.credential_id === cred.id, `the desktop has the phone's edit of ${e.name} with its link`, { credential_id: onDesk.credential_id, notes: onDesk.notes });
  }
  answer('desk-edits-checked');

  await phone('deleted-folder');
  const gone = await ctx.waitFor(async () => {
    const f = await serverFolder(tv.id, folder.id);
    return f?.deleted_at ? f : null;
  }, { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: 'the phone\'s folder delete on the server' });
  record(gone.deleted_at !== null, 'the phone\'s folder delete reached the server');
  const movedEntry = await serverRow(tv.id, inFolder.id);
  const movedSub = await serverFolder(tv.id, sub.id);
  record(movedEntry.folder_id === null && movedEntry.deleted_at === null, 'on the server the folder\'s entry is at the root and live', movedEntry);
  record(movedSub.parent_id === null && movedSub.deleted_at === null, 'on the server the subfolder is at the root and live', movedSub);
  const deskEntry = await waitForEntry(desk, inFolder.id, (x) => x !== null && x.folder_id === null, { timeoutMs: CONVERGE_MS, label: 'the folder\'s entry at the root' });
  record(deskEntry.folder_id === null, 'the desktop shows the folder\'s entry at the root', { name: deskEntry.name, folder_id: deskEntry.folder_id });
  const deskFolders = await ctx.waitFor(async () => {
    const all = await listFolders(desk);
    return !all.some((f) => f.id === folder.id) && all.find((f) => f.id === sub.id)?.parent_id === null ? all : null;
  }, { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: 'the desktop drops the folder and keeps the subfolder at the root' });
  record(true, 'the desktop dropped the folder and shows its subfolder at the root', deskFolders.map((f) => [f.name, f.parent_id]));
  await ctx.shot(desk, 'teamlink-desk-end');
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
