#!/usr/bin/env node
// 028 run tooling (not shipped): a desktop holding several vaults open, for SeveralVaultsLiveUITests in
// the iOS repo. Runs the live harness of the integration checkout (CONDUIT_DESKTOP_DIR, default the
// headless-remote workspace) against the local Appwrite. Makes a test user on <plan>, signs one desktop
// in, opens Alpha and Bravo (two personal vaults) in a fresh folder of the simulator's On My iPhone,
// plus a team vault on the Team plan, starts one outside-agent shell (no vault), and writes the handoff.
// Then it takes turns with the phone through files in <dir> (phone-<step> from the phone, <step> from
// here) and records every check in <dir>/checks.json. On a failed check it writes <dir>/desk-failed.
// Usage: host-driver.mjs <dir> <simulator udid> <free|pro|team>
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const REPO = process.env.CONDUIT_DESKTOP_DIR ?? '/Users/chris/orca/workspaces/conduit-desktop/headless-remote';
const HARNESS = path.join(REPO, 'scripts/verify');
const { buildForRun, startVite } = await import(`${HARNESS}/lib/app.mjs`);
const { scenarioContext } = await import(`${HARNESS}/lib/context.mjs`);
const { createRunContext, freePort, installSignalHandlers } = await import(`${HARNESS}/lib/run-context.mjs`);
const { deleteTestUsers, ensureLocalAppwrite } = await import(`${HARNESS}/lib/backend.mjs`);
const { connectExternalAgent } = await import(`${HARNESS}/lib/external-agents.mjs`);
const { deviceUuid, sharedEntries } = await import(`${HARNESS}/lib/sync-files.mjs`);
const { displacedShown, useHereFromDisplaced, dialogDetails } = await import(`${HARNESS}/lib/sync-flows.mjs`);
const { createTeamVault, ensureIdentityKey } = await import(`${HARNESS}/lib/team.mjs`);
const { openTeamVaultInUi, serverTeamEntries } = await import(`${HARNESS}/lib/team-flows.mjs`);

const [dir, udid, plan] = process.argv.slice(2);
if (!dir || !udid || !['free', 'pro', 'team'].includes(plan)) throw new Error('usage: host-driver.mjs <dir> <simulator udid> <free|pro|team>');
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const log = (m) => console.log(`[driver ${new Date().toISOString()}] ${m}`);
const file = (name) => path.join(dir, name);
const PW = 'verify-028-vault-pw-1';
const CONVERGE_MS = 90_000;
const HEARTBEAT_MS = 35_000;
const PHONE_MS = 900_000;
const TEAM_RECONCILE_MS = 6 * 60_000;

const checks = [];
function record(ok, what, detail, { fatal = true } = {}) {
  checks.push({ ok, what, ...(fatal ? {} : { fatal }), ...(detail === undefined ? {} : { detail }) });
  fs.writeFileSync(file('checks.json'), JSON.stringify(checks, null, 2));
  log(`${ok ? 'PASS' : fatal ? 'FAIL' : 'NOTE'} ${what}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`);
  if (!ok && fatal) throw new Error(`check failed: ${what}`);
}

/** The simulator's On My iPhone folder (the File Provider's local storage app group). */
function onMyIphone() {
  const groups = path.join(process.env.HOME, 'Library/Developer/CoreSimulator/Devices', udid, 'data/Containers/Shared/AppGroup');
  for (const g of fs.readdirSync(groups)) {
    const meta = path.join(groups, g, '.com.apple.mobile_container_manager.metadata.plist');
    if (!fs.existsSync(meta)) continue;
    const id = execFileSync('plutil', ['-extract', 'MCMMetadataIdentifier', 'raw', meta], { encoding: 'utf8' }).trim();
    if (id === 'group.com.apple.FileProvider.LocalStorage') return path.join(groups, g, 'File Provider Storage');
  }
  throw new Error(`no On My iPhone storage on simulator ${udid} (is it booted?)`);
}

const run = createRunContext({ keep: false });
let closeScenario = null;
let stopping = false;
let folder = null;
async function finish(code) {
  if (stopping) return;
  stopping = true;
  log('cleaning up');
  await closeScenario?.().catch((e) => log(`close failed: ${e.message}`));
  await run.runCleanup();
  if (folder) fs.rmSync(folder, { recursive: true, force: true });
  process.exit(code);
}
installSignalHandlers(run, () => finish(1));
run.onCleanup('delete test users', deleteTestUsers);

await ensureLocalAppwrite(log);
const mainJs = await buildForRun(run);
const vite = await startVite(run, await freePort());
const scoped = scenarioContext({ run, env: { mainJs, devServerUrl: vite.url }, step: log, scenario: `028/${plan}` });
closeScenario = scoped.close;
const ctx = scoped.ctx;
const { flows, ui } = ctx;
const scratch = path.join(run.runDir, 'scratch');
fs.mkdirSync(scratch, { recursive: true });

const openVaults = async () => (await ui.invoke(desk, 'open_vaults_list')).vaults;
const entryNames = async (vaultId) => (await ui.invoke(desk, 'entry_list', { vaultId })).map((e) => e.name);
const leases = async () => ctx.rows('personal_vault_sessions', { user_id: user.id }, { columns: 'vault_key, device_id, device_name, status, displaced_reason, heartbeat_at, expires_at, busy' });
const live = (r) => r.status === 'active' && Date.parse(r.expires_at) > Date.now();
const waitShared = (f, name) =>
  ctx.waitFor(async () => (sharedEntries(f, scratch).some((r) => r.name === name) ? true : null), { timeoutMs: CONVERGE_MS, intervalMs: 500, label: `${path.basename(f)} holds "${name}"` });
const waitDeskEntry = (vaultId, name) =>
  ctx.waitFor(async () => ((await entryNames(vaultId)).includes(name) ? true : null), { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: `the desktop's vault lists "${name}"` });
async function phone(step) {
  log(`waiting for the phone: ${step}`);
  await ctx.waitFor(() => fs.existsSync(file(`phone-${step}`)) || fs.existsSync(file('stop')) || null, { timeoutMs: PHONE_MS, intervalMs: 500, label: `phone step ${step}` });
  if (!fs.existsSync(file(`phone-${step}`))) throw new Error(`the phone test ended before ${step}`);
}
const answer = (step) => fs.writeFileSync(file(step), '');

const user = await ctx.createUser(plan);
const team = plan === 'team' ? await ctx.createTeam(user) : null;
const desk = await ctx.launchDevice('desk');
const who = await flows.signIn(desk, user);
log(`desktop signed in as ${who.email} on ${who.tier}`);

try {
  folder = path.join(onMyIphone(), `v028-${run.shortId}`);
  fs.mkdirSync(folder);
  const alphaFile = `Alpha ${run.shortId}.conduit`;
  const bravoFile = `Bravo ${run.shortId}.conduit`;
  const alpha = path.join(folder, alphaFile);
  const bravo = path.join(folder, bravoFile);
  await flows.createVault(desk, alpha, PW);
  const kA = (await openVaults()).find((v) => v.path === alpha).id;
  await ui.invoke(desk, 'entry_create', { vaultId: kA, name: 'Alpha desk', entry_type: 'ssh', host: '10.28.0.1', port: 22 });
  await ui.invoke(desk, 'vault_create', { filePath: bravo, masterPassword: PW });
  const kB = (await openVaults()).find((v) => v.path === bravo).id;
  await ui.invoke(desk, 'entry_create', { vaultId: kB, name: 'Bravo desk', entry_type: 'ssh', host: '10.28.0.2', port: 22 });
  let teamInfo = null;
  let kT = null;
  let teamVaultId = null;
  let teamOnServerAt = null;
  if (team) {
    const key = await ensureIdentityKey(desk);
    const tv = await createTeamVault(desk, team, `Team ${run.shortId}`);
    teamVaultId = tv.id;
    await openTeamVaultInUi(desk, tv);
    kT = (await openVaults()).find((v) => v.kind === 'team').id;
    await ui.invoke(desk, 'entry_create', { vaultId: kT, name: 'Team desk', entry_type: 'ssh', host: '10.28.0.3', port: 22 });
    teamInfo = { name: tv.name, passphrase: key.recoveryPassphrase, entry: 'Team desk' };
  }
  await waitShared(alpha, 'Alpha desk');
  await waitShared(bravo, 'Bravo desk');
  const open = await openVaults();
  record(
    open.filter((v) => v.kind === 'personal').length === 2 && open.filter((v) => v.kind === 'team').length === (team ? 1 : 0) && open.every((v) => v.lockReason === null),
    `the desktop holds ${team ? '2 personal and 1 team vault' : '2 personal vaults'} open`,
    open.map((v) => ({ kind: v.kind, name: v.displayName, lockReason: v.lockReason })),
  );
  if (plan === 'free') await ui.invoke(desk, 'open_vaults_activate', { vaultId: kA });

  const agent = await connectExternalAgent(ctx, desk);
  await agent.client.callTool({ name: 'local_shell_create', arguments: {} });
  const ud = deviceUuid(desk);
  const ready = await ctx.waitFor(async () => {
    const mine = (await leases()).filter((r) => r.device_id === ud && live(r));
    const a = mine.find((r) => r.vault_key === kA);
    const b = mine.find((r) => r.vault_key === kB);
    return a && b && (a.busy?.sessions ?? 0) >= 1 ? { a, b } : null;
  }, { timeoutMs: 60_000, intervalMs: 1_000, label: 'both leases live and the shell reported by a heartbeat' });
  record(true, 'one live lease per personal vault; the shell (no vault) is carried by the vault opened first', { alpha: ready.a.busy, bravo: ready.b.busy });
  record((ready.b.busy?.sessions ?? 0) === 0, 'the second vault reports no sessions of its own', ready.b.busy);
  const deskName = ready.a.device_name;

  const fakes = [];
  if (plan !== 'free') {
    const [tier] = await ctx.rows('tiers', { name: plan });
    const cap = tier?.features?.account_max_active_devices ?? 5;
    for (let i = 1; i < cap; i++) {
      const id = crypto.randomUUID();
      fakes.push(id);
      await ctx.insertRows('personal_vault_sessions', {
        user_id: user.id, vault_key: crypto.randomUUID(), device_id: id, lease_id: crypto.randomUUID(), session_nonce: crypto.randomUUID(),
        device_name: `Fake PC ${i}`, platform: 'windows', app_version: '0.18.0', expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        last_active_at: new Date(Date.now() - (60 - i) * 60_000).toISOString(),
      });
    }
    log(`${fakes.length} other devices hold live leases: the cap of ${cap} is full with the desktop counted once`);
  }

  fs.writeFileSync(file('handoff.json'), JSON.stringify({
    plan, email: user.email, password: user.password, folder: path.basename(folder), alphaFile, bravoFile,
    masterPassword: PW, alphaEntry: 'Alpha desk', deskName, signalDir: dir, team: teamInfo,
  }), { mode: 0o600 });
  answer('desk-ready');
  log(`handoff written for ${user.email}`);
  // Every change of the account's lease rows goes in the log, so each step can be read off the server.
  const names = new Map([[kA, 'alpha'], [kB, 'bravo']]);
  let lastRows = '';
  const watch = setInterval(async () => {
    const now = (await leases().catch(() => []))
      .filter((r) => !fakes.includes(r.device_id))
      .map((r) => `${r.device_id === ud ? 'desk' : 'phone'}/${names.get(r.vault_key) ?? r.vault_key.slice(0, 8)}=${r.status}${r.displaced_reason ? `(${r.displaced_reason})` : ''}`)
      .sort().join(' ');
    if (now !== lastRows) log(`leases: ${now}`);
    lastRows = now;
  }, 2_000);
  run.onCleanup('stop the lease log', () => clearInterval(watch));

  const ip = async () => (await leases()).filter((r) => r.device_id !== ud && !fakes.includes(r.device_id));
  if (plan !== 'free') {
    await phone('cap-seen');
    record((await ip()).length === 0, 'the device cap refused the phone before it took a lease', await ip());
    for (const id of fakes) await ctx.updateRows('personal_vault_sessions', { status: 'released' }, { device_id: id });
    answer('cap-cleared');

    await phone('opened-alpha');
    const rows = await leases();
    const phoneRows = rows.filter((r) => r.device_id !== ud && !fakes.includes(r.device_id));
    record(phoneRows.length === 1 && phoneRows[0].vault_key === kA && live(phoneRows[0]), 'the phone holds one live lease, on Alpha', phoneRows.map((r) => [r.vault_key === kA ? 'alpha' : r.vault_key, r.status]));
    record(rows.filter((r) => r.device_id === ud && live(r)).length === 2, 'the desktop still holds live leases on both its personal vaults');
    record(new Set(rows.filter(live).map((r) => r.device_id)).size === 2, 'two devices are counted: the desktop once, the phone once');
    await waitDeskEntry(kA, 'Alpha phone');
    record(true, 'the phone\'s edit reached the desktop\'s Alpha');
    record(!(await entryNames(kB)).includes('Alpha phone'), 'the phone\'s edit stayed out of Bravo');
    await ui.invoke(desk, 'entry_create', { vaultId: kA, name: 'Alpha desk 2', entry_type: 'ssh', host: '10.28.0.4', port: 22 });
    await waitShared(alpha, 'Alpha desk 2');
    answer('desk-edited');

    if (team) {
      await phone('opened-team');
      const onServer = await ctx.waitFor(async () => ((await serverTeamEntries(teamVaultId)).some((r) => r.name === 'Team phone') ? Date.now() : null), { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: 'the phone\'s team entry on the server' }).catch(() => null);
      record(onServer !== null, 'the phone\'s team vault edit reached the server', (await serverTeamEntries(teamVaultId)).map((r) => r.name));
      teamOnServerAt = onServer;
    } else {
      await phone('no-team');
    }
    await ctx.sleep(HEARTBEAT_MS);
    const after = await openVaults();
    record(after.every((v) => v.lockReason === null) && after.length === (team ? 3 : 2), 'every desktop vault is still open after the phone came and went', after.map((v) => [v.displayName, v.lockReason]));
    record((await leases()).filter((r) => r.device_id === ud && live(r)).length === 2, 'both desktop leases are still live through a heartbeat');
    await ctx.shot(desk, 'paid-end');
    answer('desk-done');
    if (team) {
      // Team sync applies Realtime rows whoever wrote them, so the phone's edit (same account) arrives
      // within seconds; the wait allows up to one full reconcile (every 5 minutes). Measured, not required.
      const onDesk = await ctx.waitFor(async () => ((await entryNames(kT)).includes('Team phone') ? Date.now() : null), { timeoutMs: TEAM_RECONCILE_MS, intervalMs: 2_000, label: 'the desktop lists the team entry' }).catch(() => null);
      record(onDesk !== null, 'the phone\'s team vault edit reached the desktop\'s open team vault', { secondsAfterServer: onDesk && Math.round((onDesk - teamOnServerAt) / 1000), desktopLists: await entryNames(kT) }, { fatal: false });
    }
  } else {
    await phone('took-alpha');
    await ctx.waitFor(async () => ((await openVaults()).find((v) => v.id === kA)?.lockReason === 'open_elsewhere' ? true : null), { timeoutMs: 60_000, label: 'the desktop shows Alpha locked' });
    let now = await openVaults();
    record(now.find((v) => v.id === kB)?.lockReason === null, 'on Free the phone taking Alpha leaves Bravo open on the desktop', now.map((v) => [v.displayName, v.lockReason]));
    const shown = await dialogDetails(desk);
    record(await displacedShown(desk), 'the desktop says Alpha was opened on the phone (Alpha was in front)', shown.map((d) => d.title));
    await ctx.shot(desk, 'free-alpha-taken');
    await ctx.sleep(HEARTBEAT_MS);
    const rows = await leases();
    const deskB = rows.find((r) => r.device_id === ud && r.vault_key === kB);
    const deskA = rows.find((r) => r.device_id === ud && r.vault_key === kA);
    const phoneA = rows.find((r) => r.device_id !== ud && r.vault_key === kA);
    record(live(deskB) && Date.parse(deskB.heartbeat_at) > Date.now() - HEARTBEAT_MS, 'Bravo keeps its lease through a heartbeat', { status: deskB?.status, heartbeat_at: deskB?.heartbeat_at });
    record(deskA?.status === 'displaced' && deskA.displaced_reason === 'takeover', 'only Alpha was displaced on the desktop', { status: deskA?.status, reason: deskA?.displaced_reason });
    record(phoneA && live(phoneA), 'the phone holds Alpha');
    now = await openVaults();
    record(now.find((v) => v.id === kB)?.lockReason === null, 'Bravo is still open on the desktop after a heartbeat');
    answer('desk-checked');

    await phone('edited-alpha');
    // Let the phone publish its edit before the desktop takes Alpha back.
    await waitShared(alpha, 'Alpha phone');
    const back = await useHereFromDisplaced(desk, PW);
    record(back.outcome === 'unlocked', 'the desktop takes Alpha back from its notice', { outcome: back.outcome, dialogs: back.dialogs });
    await waitDeskEntry(kA, 'Alpha phone');
    record(true, 'the phone\'s edit is in the desktop\'s Alpha after the take-back');
    now = await openVaults();
    record(now.filter((v) => v.lockReason === null).length === 2, 'both desktop vaults are open again', now.map((v) => [v.displayName, v.lockReason]));
    const moved = await ctx.waitFor(async () => {
      const mine = (await leases()).filter((r) => r.device_id === ud && live(r));
      const a = mine.find((r) => r.vault_key === kA)?.busy ?? {};
      const b = mine.find((r) => r.vault_key === kB)?.busy ?? {};
      return (b.sessions ?? 0) === 1 && (a.sessions ?? 0) === 0 ? { alpha: a, bravo: b } : null;
    }, { timeoutMs: 60_000, intervalMs: 1_000, label: 'the shell reported by Bravo, now the vault open longest' });
    record(true, 'after the take-back the shell is carried by Bravo, now the vault open longest, and still counted once', moved);
    await ctx.shot(desk, 'free-alpha-back');
    answer('desk-took-back');

    await phone('bravo-seen');
    const end = await leases();
    record(end.filter((r) => r.device_id === ud && live(r)).length === 2, 'the desktop holds both leases; the phone took nothing when it cancelled', end.map((r) => [r.device_id === ud ? 'desk' : 'phone', r.vault_key === kA ? 'alpha' : r.vault_key === kB ? 'bravo' : r.vault_key, r.status, r.displaced_reason]));
    answer('desk-done');
  }
  log('all desktop checks passed');
  await ctx.waitFor(() => fs.existsSync(file('stop')) || null, { timeoutMs: PHONE_MS, intervalMs: 500, label: 'stop' }).catch(() => {});
  await finish(0);
} catch (err) {
  log(`desktop side failed: ${err.stack ?? err.message}`);
  fs.writeFileSync(file('desk-failed'), String(err.message).slice(0, 500));
  await ctx.shot(desk, 'FAIL').catch(() => {});
  await finish(1);
}
