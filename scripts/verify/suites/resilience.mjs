// Resilience of personal vault sync (docs/MULTI_DEVICE_SYNC.md 4.2, 6.5-6.8), live: opening and
// editing while Appwrite is unreachable, a take-over that an offline device learns about when its
// link comes back, the cached Pro tier offline, team vaults beside personal sync, and export and
// import. Each scenario uses its own device names and its own folder under <cloud>/<scenario>/.

import fs from 'node:fs';
import path from 'node:path';
import { OFFLINE_BADGE, OFFLINE_TEXT, deliverFile, leaseRowsOf, ownerClaimOf, sessionFacts, syncTabStatus, waitSessionFacts } from '../lib/offline-flows.mjs';
import { readDeviceSettings, waitForSetting, writeDeviceSettings } from '../lib/settings-file.mjs';
import { clickInDialog } from '../lib/ui-forms.mjs';
import { deviceUuid, withPrivateCopy } from '../lib/sync-files.mjs';
import { TAKEOVER_TITLE, WAITING_TITLE, conflictCount, dialogDetails, displacedShown, entryById, listConflicts, unlockOutcome, useHereFromTakeover, waitForDisplaced, waitForEntry, waitForEntryInUi } from '../lib/sync-flows.mjs';
import { activeVaultType, lineageDirs, lockFromVaultPanel, openTeamVaultInUi, recoverIdentityKey, serverTeamEntries, teamVaultFile } from '../lib/team-flows.mjs';
import { addVaultMember, createTeamVault, ensureIdentityKey } from '../lib/team.mjs';
import { exportVault, importExport, previewExport } from '../lib/vault-transfer.mjs';
import { createFolder, deleteFolder } from '../lib/copy-flows.mjs';
import { scratchDir, vaultAt, waitShared } from '../lib/scenario-helpers.mjs';
import { storedEntry } from '../lib/stored-secrets.mjs';
import { db, stackEnv } from '../lib/backend.mjs';
import { dispatchDocumentEvent } from '../lib/ui.mjs';

const PW = 'verify-resilience-password-1';
const EXPORT_PASS = 'verify-export-passphrase-1';
const FREE_TEXT = 'On the Free plan a vault can be open on one device at a time.';
// A running device turns unconfirmed at its next failed heartbeat: every 30 s (6.2), or at once
// after a publish. The Realtime error alone does not change the lease.
const OFFLINE_BADGE_MS = 45_000;
// 6.2: an unconfirmed device retries acquire every 60 s; plus the RPC and one heartbeat.
const RECONFIRM_MS = 80_000;
// 6.2: after the link returns, the next heartbeat (every 30 s) answers 'displaced'; the final save takes up to 15 s.
const RECONNECT_DISPLACED_MS = 60_000;
const CONVERGE_MS = 30_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const secondsSince = (t0) => ((Date.now() - t0) / 1000).toFixed(1);

function waitLease(ctx, email, deviceId, pred, { timeoutMs = 15_000, label }) {
  return ctx.waitFor(async () => {
    const rows = await leaseRowsOf(email, deviceId);
    if (rows.length === 1 && pred(rows[0])) return rows[0];
    throw new Error(`rows ${JSON.stringify(rows.map((r) => [r.status, r.displaced_reason, r.heartbeat_at]))}`);
  }, { timeoutMs, intervalMs: 500, label });
}

/** The take-over dialog's text once its Free-plan line has rendered (it can follow the title). */
function waitFreeRuleLine(ctx, device) {
  return ctx.waitFor(async () => (await dialogDetails(device)).some((d) => d.title === TAKEOVER_TITLE && d.text.includes(FREE_TEXT)), {
    timeoutMs: 5_000,
    label: `${device.name}: "${FREE_TEXT}" in the take-over dialog`,
  });
}

async function expectNoDialogs(ctx, device, why) {
  ctx.checkEqual((await dialogDetails(device)).map((d) => d.title), [], `${device.name}: no dialog ${why}`);
}

// ---------- R1: open and edit offline, confirmed once the link returns ----------

async function offlineOpen(ctx) {
  const { flows } = ctx;
  const user = await ctx.createUser('free');
  const proxy = await ctx.backendProxy();
  const a = await ctx.launchDevice('r1a', { env: proxy.env });
  await flows.signIn(a, user);
  const vault = vaultAt(ctx, 'r1');
  proxy.cut();
  ctx.step('r1a: Appwrite link cut after sign-in');

  await flows.createVault(a, vault, PW);
  const entry = await flows.addEntry(a, { name: 'r1 server', host: '10.21.0.1', port: 22 });
  await waitShared(ctx, vault, (rows) => rows.some((r) => r.id === entry.id), 'the entry created offline');
  await flows.lockVault(a);
  await flows.openVault(a, vault, PW, { expect: 'unlocked' });
  ctx.step('r1a opened the existing vault while offline');
  const offline = await waitSessionFacts(a, (f) => f.badge === OFFLINE_BADGE, { timeoutMs: OFFLINE_BADGE_MS, label: 'offline badge' });
  ctx.checkEqual({ limit: offline.limit, softLocked: offline.softLocked }, { limit: 1, softLocked: false }, `unconfirmed Free device: limit 1, not locked (source ${offline.source})`);
  const tab = await syncTabStatus(a);
  ctx.checkEqual(tab.detail, OFFLINE_TEXT, `Settings > Sync shows the offline badge (status "${tab.status}", ${tab.plan})`);
  await ctx.shot(a, 'offline-badge');

  await flows.updateEntry(a, entry.id, { host: '10.21.0.2' });
  const second = await flows.addEntry(a, { name: 'r1 offline', host: '10.21.0.3', port: 22 });
  await waitShared(ctx, vault, (rows) => rows.some((r) => r.id === entry.id && r.host === '10.21.0.2') && rows.some((r) => r.id === second.id), 'the offline edits');
  ctx.step('offline edits are in the shared file');
  const ua = deviceUuid(a);
  ctx.checkEqual(await leaseRowsOf(user.email, ua), [], 'the server has no lease row while r1a is offline');
  ctx.check(proxy.stats().refused > 0, `r1a tried to reach Appwrite while cut (${JSON.stringify(proxy.stats())})`);

  proxy.restore();
  const t0 = Date.now();
  const row = await waitLease(ctx, user.email, ua, (r) => r.status === 'active', { timeoutMs: RECONFIRM_MS, label: 'r1a: an active lease row after the link returned' });
  ctx.step(`lease row appeared ${secondsSince(t0)} s after the link returned, without user action`);
  ctx.checkEqual(row.vault_key, offline.lineageId, 'the lease is for the open vault');
  const online = await waitSessionFacts(a, (f) => f.badge === null && f.source === 'server', { timeoutMs: 10_000, label: 'confirmed: badge gone, limit from the server' });
  ctx.checkEqual(online.limit, 1, 'the server limit is 1 on Free');
  const tabOnline = await syncTabStatus(a);
  ctx.check(tabOnline.detail !== OFFLINE_TEXT, `Settings > Sync no longer shows the offline badge (detail "${tabOnline.detail}")`);
  await expectNoDialogs(ctx, a, 'after reconnecting (no other device holds the vault)');
  await ctx.shot(a, 'confirmed');
}

// ---------- R2: taken over while offline; learns it on reconnect ----------

async function offlineTakeoverReconnect(ctx) {
  const { flows, ui } = ctx;
  const user = await ctx.createUser('free');
  const proxy = await ctx.backendProxy();
  const [a, b] = await Promise.all([ctx.launchDevice('r2a', { env: proxy.env }), ctx.launchDevice('r2b')]);
  await Promise.all([flows.signIn(a, user), flows.signIn(b, user)]);
  // Each device has its own copy of the drive folder, so B's publishes (and its owner claim) do
  // not reach A until the harness delivers them: A can only learn of the take-over from the server.
  const fileA = vaultAt(ctx, 'r2', 'devA', 'Drive');
  const fileB = vaultAt(ctx, 'r2', 'devB', 'Drive');
  await flows.createVault(a, fileA, PW);
  const e1 = await flows.addEntry(a, { name: 'r2 server', host: '10.22.0.1', port: 22 });
  await waitShared(ctx, fileA, (rows) => rows.some((r) => r.id === e1.id), 'A published e1');
  const [ua, ub] = [deviceUuid(a), deviceUuid(b)];
  await waitLease(ctx, user.email, ua, (r) => r.status === 'active', { label: 'A holds the lease' });

  proxy.cut();
  const cutAt = Date.now();
  await flows.updateEntry(a, e1.id, { host: '10.22.0.99' });
  const e2 = await flows.addEntry(a, { name: 'r2 offline', host: '10.22.0.2', port: 22 });
  await waitShared(ctx, fileA, (rows) => rows.some((r) => r.id === e1.id && r.host === '10.22.0.99') && rows.some((r) => r.id === e2.id), 'A\'s offline edits');
  await waitSessionFacts(a, (f) => f.badge === OFFLINE_BADGE, { timeoutMs: OFFLINE_BADGE_MS, label: 'offline badge' });
  ctx.step(`A offline: edits published, badge ${secondsSince(cutAt)} s after the cut`);
  deliverFile(fileA, fileB);
  ctx.step('A\'s offline edits published; the drive delivered A\'s file to B');

  const res = await flows.openVault(b, fileB, PW);
  ctx.checkEqual({ outcome: res.outcome, dialogs: res.dialogs }, { outcome: 'dialog', dialogs: [TAKEOVER_TITLE] }, 'B is offered a take-over (the server still sees A)');
  await waitFreeRuleLine(ctx, b);
  await ctx.shot(b, 'takeover-dialog');
  await useHereFromTakeover(b);
  await waitForEntry(b, e1.id, (e) => e?.host === '10.22.0.99', { label: 'A\'s offline host edit' });
  await waitForEntry(b, e2.id, (e) => e !== null, { label: 'A\'s offline entry' });
  ctx.step(`B took over ${secondsSince(cutAt)} s after the cut and has A's offline edits`);
  const displacedRow = await waitLease(ctx, user.email, ua, (r) => r.status === 'displaced' && r.displaced_reason === 'takeover' && r.displaced_by_device === ub, { label: 'A displaced on the server' });

  ctx.check(!(await displacedShown(a)) && (await ui.invoke(a, 'vault_is_unlocked')), 'A, still offline, has not learned of the take-over');
  await flows.updateEntry(a, e2.id, { port: 2202 });
  await waitShared(ctx, fileA, (rows) => rows.some((r) => r.id === e2.id && r.port === 2202), 'A\'s edit made after the take-over');

  proxy.restore();
  const t0 = Date.now();
  const modal = await waitForDisplaced(a, { timeoutMs: RECONNECT_DISPLACED_MS });
  ctx.step(`A displaced ${secondsSince(t0)} s after the link returned: "${modal.title}"`);
  ctx.check(modal.text.includes('This vault is now open on'), `take-over wording: ${modal.text.slice(0, 200)}`);
  ctx.check(modal.text.includes('Your changes from this device were saved.'), 'A saved its changes before locking');
  await ctx.shot(a, 'displaced-after-reconnect');
  await waitSessionFacts(a, (f) => f.softLocked, { timeoutMs: 10_000, label: 'soft-locked' });
  ctx.check(!(await ui.invoke(a, 'vault_is_unlocked')), 'A is locked');

  const released = await waitLease(ctx, user.email, ua, (r) => r.status === 'displaced' && Date.parse(r.heartbeat_at) > Date.parse(displacedRow.heartbeat_at) && r.pending_changes === false, { label: 'A reported its final save' });
  ctx.checkEqual({ reason: released.displaced_reason, by: released.displaced_by_device }, { reason: 'takeover', by: ub }, 'A\'s row still records the take-over by B');
  await waitLease(ctx, user.email, ub, (r) => r.status === 'active', { label: 'B keeps the lease' });
  const onA = await waitShared(ctx, fileA, (rows) => rows.some((r) => r.id === e2.id && r.port === 2202) && rows.some((r) => r.id === e1.id && r.host === '10.22.0.99'), 'nothing lost');
  ctx.step(`A's shared file keeps all ${onA.length} rows, the post-take-over edit included`);
  ctx.check(!(await displacedShown(b)), 'B keeps the vault');
}

// ---------- R3: the cached Pro tier while offline ----------

/** Sign in once online (the app caches the tier in settings.json), then quit. */
async function onlineOnce(ctx, devices, user) {
  await Promise.all(devices.map((d) => ctx.flows.signIn(d, user)));
  await Promise.all(devices.map((d) => waitForSetting(d, 'cached_tier_capabilities', (v) => v?.vault_max_open_devices === -1)));
  await Promise.all(devices.map((d) => ctx.quitDevice(d)));
}

/** Relaunches `name` behind the (cut) proxy; it must come up signed in from the cached session. */
async function relaunchCached(ctx, name, proxy, user) {
  const d = await ctx.launchDevice(name, { env: proxy.env });
  await ctx.flows.waitForScreen(d, 'hub');
  const auth = await ctx.ui.invoke(d, 'auth_get_state');
  ctx.checkEqual({ mode: auth.authMode, user: auth.user?.id }, { mode: 'cached', user: user.id }, `${name} relaunched offline in cached mode`);
  return d;
}

/** Opening `vault` offline, with the signed-out device's claim live, gives the one-device take-over dialog. */
async function expectFreeTakeover(ctx, device, vault, why) {
  const res = await ctx.flows.openVault(device, vault, PW);
  ctx.checkEqual({ outcome: res.outcome, dialogs: res.dialogs }, { outcome: 'dialog', dialogs: [TAKEOVER_TITLE] }, `${device.name} (${why}) honors the claim`);
  await waitFreeRuleLine(ctx, device);
}

async function cachedProOffline(ctx) {
  const { flows } = ctx;
  const user = await ctx.createUser('pro');
  const proxy = await ctx.backendProxy();
  const [a, b0, c0] = await Promise.all([ctx.launchDevice('r3a'), ctx.launchDevice('r3b', { env: proxy.env }), ctx.launchDevice('r3c', { env: proxy.env })]);
  await Promise.all([flows.signIn(a, user), onlineOnce(ctx, [b0, c0], user)]);
  ctx.step('r3b and r3c signed in once online (tier cached: vault_max_open_devices -1) and quit');

  const vault = vaultAt(ctx, 'r3');
  await flows.createVault(a, vault, PW);
  const ua = deviceUuid(a);
  await waitLease(ctx, user.email, ua, (r) => r.status === 'active', { label: 'A holds a lease' });
  // A signed-out device counts as Free (6.7): it writes an owner claim that limit-1 devices honor.
  // It must have confirmed ownership while signed in first, or the owner tag refuses it (plan enforcement 3.4).
  const l = await ctx.launchDevice('r3l');
  await flows.signIn(l, user);
  await flows.openVault(l, vault, PW, { expect: 'unlocked' });
  await flows.lockVault(l);
  await flows.signOut(l);
  await flows.enterLocalMode(l);
  // 6.11 signed out: r3a's presence says it has the vault open, so r3l may briefly show "Getting the latest changes".
  const first = await flows.openVault(l, vault, PW);
  const lres = first.outcome === 'dialog' && first.dialogs.every((t) => t === WAITING_TITLE) ? await unlockOutcome(l) : first;
  ctx.checkEqual(lres.outcome, 'unlocked', `the signed-out device opens the Pro vault (first: ${first.outcome} ${first.dialogs?.join(', ') ?? ''})`);
  const ul = deviceUuid(l);
  await ctx.waitFor(() => ownerClaimOf(vault, scratchDir(ctx)) === ul, { timeoutMs: CONVERGE_MS, intervalMs: 500, label: 'the signed-out device\'s owner claim in the shared file' });
  ctx.step('r3l (signed out) holds the owner claim in the shared file');

  proxy.cut();
  const stale = new Date(Date.now() - 8 * DAY_MS).toISOString();
  writeDeviceSettings(c0, { cached_tier_timestamp: stale });
  const [b, cStale] = await Promise.all([relaunchCached(ctx, 'r3b', proxy, user), relaunchCached(ctx, 'r3c', proxy, user)]);
  ctx.step(`r3b and r3c relaunched with Appwrite cut; r3c's cached_tier_timestamp set to ${stale} (8 days old)`);
  await expectFreeTakeover(ctx, cStale, vault, 'an 8-day-old cache');
  await clickInDialog(cStale, TAKEOVER_TITLE, 'Cancel');
  await ctx.waitFor(async () => (await dialogDetails(cStale)).length === 0, { timeoutMs: 10_000, label: 'r3c: take-over dialog closed' });
  await ctx.quitDevice(cStale);

  const future = new Date(Date.now() + DAY_MS).toISOString();
  writeDeviceSettings(cStale, { cached_tier_timestamp: future });
  const c = await relaunchCached(ctx, 'r3c', proxy, user);
  await expectFreeTakeover(ctx, c, vault, 'a cache dated in the future');
  await ctx.shot(c, 'future-cache-takeover');
  await useHereFromTakeover(c);
  const factsC = await waitSessionFacts(c, (f) => f.limit !== null && f.badge === OFFLINE_BADGE, { label: 'r3c open offline' });
  ctx.checkEqual({ limit: factsC.limit, source: factsC.source }, { limit: 1, source: 'default' }, 'a cache dated in the future is rejected: limit 1');
  ctx.checkEqual(readDeviceSettings(c).cached_tier_timestamp, future, 'r3c kept the future-dated cache it rejected');
  await ctx.waitFor(() => ownerClaimOf(vault, scratchDir(ctx)) === deviceUuid(c), { timeoutMs: CONVERGE_MS, intervalMs: 500, label: 'r3c\'s owner claim in the shared file' });

  const openB = await flows.openVault(b, vault, PW);
  ctx.checkEqual({ outcome: openB.outcome, dialogs: openB.dialogs ?? [] }, { outcome: 'unlocked', dialogs: [] }, 'r3b (cache within 7 days) opens with no take-over prompt, although r3c\'s claim is live');
  const factsB = await waitSessionFacts(b, (f) => f.limit !== null && f.badge === OFFLINE_BADGE, { label: 'r3b open offline' });
  ctx.checkEqual({ limit: factsB.limit, source: factsB.source }, { limit: -1, source: 'tier-cache' }, 'r3b\'s limit comes from the cached Pro tier');
  await ctx.shot(b, 'cached-pro-open');

  const eb = await flows.addEntry(b, { name: 'r3 from offline b', host: '10.23.0.2', port: 22 });
  await waitForEntry(a, eb.id, (e) => e !== null, { timeoutMs: CONVERGE_MS, label: 'r3b\'s entry on r3a' });
  ctx.step('three devices have the Pro vault open; r3b\'s offline edit reached r3a');
  for (const d of [a, b]) ctx.check(!(await displacedShown(d)), `${d.name} keeps the vault`);
  const rows = await ctx.leaseRows(user.email);
  // r3l's released row is from its signed-in open before it went signed out.
  ctx.checkEqual(rows.filter((r) => r.status === 'active').map((r) => r.device_id), [ua], 'only r3a (online) holds a server lease');
}

// ---------- R4: team vaults beside personal sync ----------

async function teamVaultRegression(ctx) {
  const { flows } = ctx;
  const user = await ctx.createUser('team');
  const team = await ctx.createTeam(user);
  const [a, b] = await Promise.all([ctx.launchDevice('r4a'), ctx.launchDevice('r4b')]);
  const who = await Promise.all([flows.signIn(a, user), flows.signIn(b, user)]);
  ctx.checkEqual(who.map((w) => w.tier), ['team', 'team'], 'both devices signed in on the Team plan');

  const personal = vaultAt(ctx, 'r4');
  await flows.createVault(a, personal, PW);
  const p1 = await flows.addEntry(a, { name: 'r4 personal', host: '10.24.0.1', port: 22 });
  await flows.openVault(b, personal, PW, { expect: 'unlocked' });
  await waitForEntry(b, p1.id, (e) => e !== null, { label: 'the personal entry' });
  const lineage = (await sessionFacts(a)).lineageId;
  const dirs = new Map([a, b].map((d) => [d.name, lineageDirs(d)]));
  for (const d of [a, b]) ctx.check(dirs.get(d.name).some((x) => x.endsWith(`/${lineage}`)), `${d.name} has the personal vault's lineage folder (${dirs.get(d.name).join(', ')})`);
  const keysOf = async () => [...new Set((await ctx.leaseRows(user.email)).map((r) => r.vault_key))].sort();
  ctx.checkEqual(await keysOf(), [lineage], 'lease rows exist only for the personal vault');
  ctx.step(`personal vault syncs between r4a and r4b (lineage ${lineage.slice(0, 8)})`);

  const key = await ensureIdentityKey(a);
  ctx.check(key.created, 'r4a created the identity key');
  const tv = await createTeamVault(a, team, `R4 team ${ctx.run.shortId}`);
  await flows.lockVault(a);
  await openTeamVaultInUi(a, tv);
  const t1 = await flows.addEntry(a, { name: 'r4 team one', host: '10.24.1.1', port: 22 });
  const t2 = await flows.addEntry(a, { name: 'r4 team two', host: '10.24.1.2', port: 22 });
  await ctx.waitFor(async () => {
    const ids = (await serverTeamEntries(tv.id)).map((r) => r.id);
    return [t1.id, t2.id].every((id) => ids.includes(id));
  }, { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: 'the team entries in vault_entries' });
  ctx.step(`team vault ${tv.id.slice(0, 8)} created on r4a; its entries reached the server`);

  await flows.lockVault(b);
  await recoverIdentityKey(b, key.recoveryPassphrase);
  await openTeamVaultInUi(b, tv);
  await waitForEntry(b, t1.id, (e) => e?.host === '10.24.1.1', { timeoutMs: CONVERGE_MS, label: 'team entry one via team sync' });
  await waitForEntry(b, t2.id, (e) => e?.host === '10.24.1.2', { timeoutMs: CONVERGE_MS, label: 'team entry two via team sync' });
  await waitForEntryInUi(b, t1.name);
  await ctx.shot(b, 'team-vault-entries');

  for (const d of [a, b]) {
    ctx.checkEqual(lineageDirs(d), dirs.get(d.name), `${d.name}: the team vault added no personal-sync lineage folder`);
    const cache = teamVaultFile(d, tv.id);
    ctx.check(fs.existsSync(cache), `${d.name}: the team vault's local cache exists (${path.relative(d.root, cache)})`);
    const syncTables = withPrivateCopy(cache, scratchDir(ctx), (db) => db.prepare("select count(*) as n from sqlite_master where name = 'sync_state'").get().n);
    const lineageRow = syncTables === 0 ? null : withPrivateCopy(cache, scratchDir(ctx), (db) => db.prepare("select value from sync_state where key = 'lineage_id'").get()?.value ?? null);
    ctx.checkEqual(lineageRow, null, `${d.name}: the team vault file has no sync lineage`);
    ctx.checkEqual((await sessionFacts(d)).lineageId, null, `${d.name}: personal sync is not running for the team vault`);
  }
  ctx.checkEqual(await keysOf(), [lineage], 'no personal_vault_sessions row for the team vault');

  await Promise.all([lockFromVaultPanel(a, tv.name), lockFromVaultPanel(b, tv.name)]);
  await flows.openVault(a, personal, PW, { expect: 'unlocked' });
  await flows.openVault(b, personal, PW, { expect: 'unlocked' });
  ctx.checkEqual([await activeVaultType(a), await activeVaultType(b)], ['personal', 'personal'], 'both devices are back on the personal vault');
  await flows.updateEntry(a, p1.id, { host: '10.24.0.2' });
  const p2 = await flows.addEntry(b, { name: 'r4 personal two', host: '10.24.0.3', port: 22 });
  await waitForEntry(b, p1.id, (e) => e?.host === '10.24.0.2', { timeoutMs: CONVERGE_MS, label: 'r4a\'s personal edit' });
  await waitForEntry(a, p2.id, (e) => e !== null, { timeoutMs: CONVERGE_MS, label: 'r4b\'s personal entry' });
  const names = (await flows.listEntries(a)).map((e) => e.name);
  ctx.check(!names.includes(t1.name) && !names.includes(t2.name), 'no team entry leaked into the personal vault');
  ctx.checkEqual(await keysOf(), [lineage], 'lease rows are still only for the personal vault');
  ctx.step('personal sync works both ways after using the team vault');
}

// ---------- R6: team vault edits between two devices of one account ----------

// Team sync's full reconcile runs every 5 minutes; edits here must arrive by Realtime, far sooner.
const TEAM_LIVE_MS = 30_000;

async function teamVaultSameAccountLive(ctx) {
  const { flows, ui } = ctx;
  const user = await ctx.createUser('team');
  const team = await ctx.createTeam(user);
  const [a, b] = await Promise.all([ctx.launchDevice('r6a'), ctx.launchDevice('r6b')]);
  await Promise.all([flows.signIn(a, user), flows.signIn(b, user)]);

  const key = await ensureIdentityKey(a);
  const tv = await createTeamVault(a, team, `R6 team ${ctx.run.shortId}`);
  await openTeamVaultInUi(a, tv);
  const e1 = await flows.addEntry(a, { name: 'r6 shared', host: '10.26.0.1', port: 22 });
  await ctx.waitFor(async () => (await serverTeamEntries(tv.id)).some((r) => r.id === e1.id), { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: 'r6 shared in vault_entries' });
  await recoverIdentityKey(b, key.recoveryPassphrase);
  await openTeamVaultInUi(b, tv);
  await waitForEntry(b, e1.id, (e) => e?.host === '10.26.0.1', { timeoutMs: CONVERGE_MS, label: 'r6 shared on opening the team vault' });
  ctx.step(`team vault ${tv.id.slice(0, 8)} open on r6a and r6b, one account`);

  let t0 = Date.now();
  await flows.updateEntry(a, e1.id, { host: '10.26.0.2' });
  const edited = await entryById(a, e1.id);
  await waitForEntry(b, e1.id, (e) => e?.host === '10.26.0.2', { timeoutMs: TEAM_LIVE_MS, label: 'r6a\'s edit, live' });
  ctx.step(`r6a's edit reached r6b in ${secondsSince(t0)} s`);

  t0 = Date.now();
  const e2 = await flows.addEntry(b, { name: 'r6 from b', host: '10.26.1.1', port: 22 });
  const folder = await createFolder(b, 'R6 folder');
  await waitForEntry(a, e2.id, (e) => e?.host === '10.26.1.1', { timeoutMs: TEAM_LIVE_MS, label: 'r6b\'s new entry, live' });
  await ctx.waitFor(async () => (await ui.invoke(a, 'folder_list')).some((f) => f.id === folder.id), { timeoutMs: TEAM_LIVE_MS, intervalMs: 500, label: 'r6a: r6b\'s folder, live' });
  ctx.step(`r6b's new entry and folder reached r6a in ${secondsSince(t0)} s`);

  const afterEcho = await entryById(a, e1.id);
  ctx.checkEqual([afterEcho.host, afterEcho.updated_at], [edited.host, edited.updated_at], 'r6a: its own edit came back from the server without changing the entry');

  t0 = Date.now();
  await flows.deleteEntry(b, e2.id);
  await waitForEntry(a, e2.id, (e) => e === null, { timeoutMs: TEAM_LIVE_MS, label: 'r6b\'s delete, live' });
  ctx.step(`r6b's delete reached r6a in ${secondsSince(t0)} s`);
  await waitForEntryInUi(a, e1.name);
  await ctx.shot(a, 'team-vault-live-same-account');
}

const TEAM_KEY_CHANGED = 'The key of this vault changed. Your saved copy is kept. Ask a vault admin before you go on.';

// A second member has a saved copy on disk while the admin rotates the team key: the copy keeps its key.
async function teamKeyRotation(ctx) {
  const { flows, ui } = ctx;
  const owner = await ctx.createUser('team');
  const editor = await ctx.createUser('team');
  const team = await ctx.createTeam(owner, { members: [{ user: editor, role: 'member' }] });
  const [a, b] = await Promise.all([ctx.launchDevice('rotate-a'), ctx.launchDevice('rotate-b')]);
  await Promise.all([flows.signIn(a, owner), flows.signIn(b, editor)]);
  await ensureIdentityKey(b);
  const tv = await createTeamVault(a, team, `Rotation ${ctx.run.shortId}`);
  await openTeamVaultInUi(a, tv);
  await addVaultMember(a, tv.id, editor.id, 'editor');
  await openTeamVaultInUi(b, tv);
  const input = { entry_type: 'credential', name: 'Shared test login', password: 'example-before-rotation' };
  const entry = await flows.addEntry(b, input);
  const checkValue = (device, value) => ctx.waitFor(async () => (await storedEntry(device, entry.id))?.password === value, {
    timeoutMs: TEAM_LIVE_MS, intervalMs: 500, label: `${device.name} reads the expected team credential`,
  });
  await checkValue(a, input.password);
  await lockFromVaultPanel(b, tv.name);
  // Rotation defaults off. Only open the gate for the local test, preserving its previous state.
  const key = 'team_vault_rotation';
  if (stackEnv().APPWRITE_PROJECT_ID !== 'conduit-dev') throw new Error('Rotation rehearsal requires the local conduit-dev stack');
  const [prior] = await ctx.rows('app_config', { key });
  const restore = ctx.run.onCleanup('restore local rotation setting', async () => {
    const result = prior
      ? await db().from('app_config').upsert(prior, { onConflict: 'key' })
      : await db().from('app_config').delete().eq('key', key);
    if (result.error) throw new Error('Could not restore the local rotation setting');
  });
  try {
    const { error } = await db().from('app_config').upsert({ key, value: true }, { onConflict: 'key' });
    if (error) throw new Error('Could not enable rotation locally: ' + error.message);
    await a.page.evaluate(() => document.dispatchEvent(new CustomEvent('conduit:vault-settings', { detail: { tab: 'members' } })));
    await ui.clickText(a, 'Rotate key', { selector: '[role="dialog"] button' });
    await ui.waitForText(a, 'Give these 2 people the new vault key?');
    const named = await a.page.evaluate(() => document.querySelector('[data-testid="new-key-members"]').textContent);
    ctx.check([owner, editor].every((u) => named.includes(u.email)), `the question names everyone who gets the new key: ${named}`);
    await ui.screenshot(a, 'rotate-names');
    await ui.clickText(a, 'Give them the new key', { selector: '[role="dialog"] button' });
    await ctx.waitFor(async () => (await ctx.rows('team_vaults', { id: tv.id }))[0].key_version === 2, { timeoutMs: CONVERGE_MS, intervalMs: 500, label: 'the new version is active' });
    await ui.clickText(a, 'Done', { selector: '[data-cv-dialog-footer] button' });
  } finally {
    await restore();
  }
  const [active] = await ctx.rows('team_vaults', { id: tv.id });
  ctx.checkEqual(active.key_version, 2, 'the new version is active');
  const wraps = await ctx.rows('vault_key_wraps', { team_vault_id: tv.id, key_version: 2 });
  ctx.checkEqual(wraps.map((r) => r.user_id).sort(), [owner.id, editor.id].sort(), 'both members have the new key');
  await flows.updateEntry(a, entry.id, { password: 'example-after-rotation' });
  await checkValue(a, 'example-after-rotation');
  const sent = async () => (await ctx.rows('vault_entries', { vault_id: tv.id })).find((r) => r.id === entry.id);
  await ctx.waitFor(async () => (await sent())?.updated_by === owner.id, { timeoutMs: TEAM_LIVE_MS, intervalMs: 500, label: 'the owner\'s edit under the new key on the server' });
  ctx.step('the owner goes on in the vault under the new key');

  const before = await sent();
  const copy = fs.readFileSync(teamVaultFile(b, tv.id));
  await dispatchDocumentEvent(b, 'conduit:team-vault-unlock', { id: tv.id, name: tv.name });
  await ui.waitForText(b, TEAM_KEY_CHANGED, { timeoutMs: TEAM_LIVE_MS });
  await ctx.shot(b, 'team-key-changed');
  ctx.check((await activeVaultType(b)) !== 'team', 'the vault did not open for the editor');
  ctx.check(copy.equals(fs.readFileSync(teamVaultFile(b, tv.id))), 'the editor\'s saved copy is unchanged');
  ctx.checkEqual(await sent(), before, 'the editor sent nothing');
  await ui.clickText(b, 'Cancel', { exact: true, selector: '[data-cv-dialog-footer] button' });
}

// ---------- R7: team vault with one device offline ----------

// After the link returns, team sync retries with backoff up to 30 s, then a reconcile sends what waited.
const TEAM_RECONNECT_MS = 60_000;

async function teamVaultOffline(ctx) {
  const { flows, ui } = ctx;
  const user = await ctx.createUser('team');
  const team = await ctx.createTeam(user);
  const proxy = await ctx.backendProxy();
  const [a, b] = await Promise.all([ctx.launchDevice('r7a', { env: proxy.env }), ctx.launchDevice('r7b')]);
  await Promise.all([flows.signIn(a, user), flows.signIn(b, user)]);

  const key = await ensureIdentityKey(a);
  const tv = await createTeamVault(a, team, `R7 team ${ctx.run.shortId}`);
  await openTeamVaultInUi(a, tv);
  const made = [];
  for (const n of [1, 2, 3, 4]) made.push(await flows.addEntry(a, { name: `r7 entry ${n}`, host: `10.27.0.${n}`, port: 22 }));
  await ctx.waitFor(async () => (await serverTeamEntries(tv.id)).length === 4, { timeoutMs: CONVERGE_MS, intervalMs: 1_000, label: 'the four team entries in vault_entries' });
  await recoverIdentityKey(b, key.recoveryPassphrase);
  await openTeamVaultInUi(b, tv);
  for (const e of made) await waitForEntry(b, e.id, (x) => x !== null, { timeoutMs: CONVERGE_MS, label: `${e.name} on r7b` });

  const cred = await flows.addEntry(b, { name: 'r7 admin login', entry_type: 'credential', host: null, port: null, username: 'admin', password: 'r7-cred-secret' });
  const linked = await flows.addEntry(b, { name: 'r7 linked', host: '10.27.1.1', port: 22, credential_id: cred.id });
  await waitForEntry(a, linked.id, (x) => x?.credential_id === cred.id, { timeoutMs: TEAM_LIVE_MS, label: 'r7b\'s entry with its linked credential' });
  ctx.step('r7b\'s entry arrived on r7a with its linked credential');

  const folder = await createFolder(a, 'R7 folder');
  const inFolder = await flows.addEntry(a, { name: 'r7 in folder', host: '10.27.2.1', port: 22, folder_id: folder.id });
  await waitForEntry(b, inFolder.id, (x) => x !== null, { timeoutMs: TEAM_LIVE_MS, label: 'the entry in r7a\'s folder' });
  await deleteFolder(a, folder.id);
  await waitForEntry(b, inFolder.id, (x) => x === null, { timeoutMs: TEAM_LIVE_MS, label: 'the entry of r7a\'s deleted folder gone' });
  ctx.check(!(await serverTeamEntries(tv.id)).some((r) => r.id === inFolder.id), 'the deleted folder\'s entry is deleted on the server too');
  ctx.step('r7a deleted a folder: its entry is gone on the server and on r7b');

  proxy.cut();
  const [one, two, three, four] = made;
  await flows.updateEntry(a, one.id, { host: '10.27.0.11' });
  await flows.updateEntry(a, two.id, { host: '10.27.0.12' });
  await flows.deleteEntry(a, three.id);
  await flows.deleteEntry(b, four.id);
  await ctx.waitFor(async () => (await ui.invoke(a, 'team_vault_sync_state', { teamVaultId: tv.id }))?.status === 'offline', { timeoutMs: CONVERGE_MS, intervalMs: 500, label: 'r7a: team sync shows offline' });
  await waitForEntry(b, four.id, (x) => x === null, { label: 'r7b\'s own delete' });
  const server = await serverTeamEntries(tv.id);
  ctx.check(server.find((r) => r.id === one.id)?.host === '10.27.0.1' && server.some((r) => r.id === three.id), 'r7a\'s edits and delete did not reach the server while its link was cut');
  ctx.check(proxy.stats().refused > 0, `r7a tried to reach Appwrite while cut (${JSON.stringify(proxy.stats())})`);
  ctx.step('r7a edited two entries and deleted one with its link cut; r7b deleted another meanwhile');

  proxy.restore();
  const t0 = Date.now();
  await ctx.waitFor(async () => {
    const rows = await serverTeamEntries(tv.id);
    const host = (id) => rows.find((r) => r.id === id)?.host;
    return host(one.id) === '10.27.0.11' && host(two.id) === '10.27.0.12' && !rows.some((r) => r.id === three.id);
  }, { timeoutMs: TEAM_RECONNECT_MS, intervalMs: 1_000, label: 'r7a\'s offline edits and delete on the server' });
  ctx.step(`r7a's offline edits and delete reached the server ${secondsSince(t0)} s after the link returned`);
  await waitForEntry(a, four.id, (x) => x === null, { timeoutMs: TEAM_RECONNECT_MS, label: 'r7b\'s delete, made while r7a was offline' });
  ctx.step(`r7b's delete reached r7a ${secondsSince(t0)} s after the link returned`);
  await waitForEntry(b, one.id, (x) => x?.host === '10.27.0.11', { timeoutMs: TEAM_LIVE_MS, label: 'r7a\'s offline edit on r7b' });
  await waitForEntry(b, three.id, (x) => x === null, { timeoutMs: TEAM_LIVE_MS, label: 'r7a\'s offline delete on r7b' });
  ctx.checkEqual((await entryById(a, linked.id))?.credential_id, cred.id, 'r7a: the entry still names its linked credential');

  proxy.cut();
  await flows.updateEntry(a, two.id, { host: '10.27.0.22' });
  await ctx.waitFor(async () => (await ui.invoke(a, 'team_vault_sync_state', { teamVaultId: tv.id }))?.status === 'offline', { timeoutMs: CONVERGE_MS, intervalMs: 500, label: 'r7a: team sync offline again' });
  ctx.checkEqual(await ctx.quitDevice(a), 'quit', 'r7a quit normally with an edit not yet on the server');
  proxy.restore();
  const a2 = await ctx.launchDevice('r7a', { env: proxy.env });
  await ctx.waitFor(async () => (await ui.invoke(a2, 'auth_get_state'))?.isAuthenticated === true, { timeoutMs: CONVERGE_MS, intervalMs: 500, label: 'r7a signed in after the relaunch' });
  await openTeamVaultInUi(a2, tv);
  await ctx.waitFor(async () => (await serverTeamEntries(tv.id)).find((r) => r.id === two.id)?.host === '10.27.0.22', { timeoutMs: TEAM_RECONNECT_MS, intervalMs: 1_000, label: 'r7a\'s edit from before the quit on the server' });
  await waitForEntry(b, two.id, (x) => x?.host === '10.27.0.22', { timeoutMs: TEAM_LIVE_MS, label: 'r7a\'s edit from before the quit on r7b' });
  ctx.checkEqual((await entryById(a2, two.id))?.host, '10.27.0.22', 'r7a kept its edit through the quit');
  ctx.step('an edit made offline just before a quit reached the server after the relaunch');
  await waitForEntryInUi(a2, one.name);
  await ctx.shot(a2, 'team-vault-after-offline');
}

// ---------- R5: export and import ----------

async function exportAndImport(ctx) {
  const { flows, ui } = ctx;
  const user = await ctx.createUser('pro');
  const [a, b] = await Promise.all([ctx.launchDevice('r5a'), ctx.launchDevice('r5b')]);
  await Promise.all([flows.signIn(a, user), flows.signIn(b, user)]);

  const source = vaultAt(ctx, 'r5', 'source');
  await flows.createVault(a, source, PW);
  const folder = await createFolder(a, 'R5 Servers');
  const cred = await flows.addEntry(a, { name: 'r5 admin login', entry_type: 'credential', host: null, port: null, username: 'admin', password: 'r5-cred-secret' });
  const ssh = await flows.addEntry(a, { name: 'r5 web01', host: '10.25.0.11', port: 22, folder_id: folder.id, credential_id: cred.id });
  const web = await flows.addEntry(a, { name: 'r5 portal', entry_type: 'web', host: 'https://portal.r5.test', port: null, folder_id: folder.id, username: 'ops', password: 'r5-web-secret' });
  const file = path.join(scratchDir(ctx), `r5-${ctx.run.shortId}.conduit-export`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const exported = await exportVault(a, file, EXPORT_PASS);
  ctx.checkEqual(exported, { folderCount: 1, entryCount: 3 }, 'export_execute wrote 1 folder and 3 entries');
  const preview = await previewExport(a, file, EXPORT_PASS);
  ctx.checkEqual({ entries: preview.entry_count, folders: preview.folder_tree.map((f) => f.name) }, { entries: 3, folders: ['R5 Servers'] }, 'the preview reads the export');
  const wrong = await ui.invokeResult(a, 'import_preview_export', { filePath: file, passphrase: 'not-the-passphrase' });
  ctx.check(!wrong.ok, 'a wrong passphrase cannot read the export');
  await flows.lockVault(a);

  const target = vaultAt(ctx, 'r5', 'target');
  await flows.createVault(a, target, PW);
  const y = await flows.addEntry(a, { name: 'r5 conflicted', host: '10.25.1.1', port: 22 });
  await flows.openVault(b, target, PW, { expect: 'unlocked' });
  await waitForEntry(b, y.id, (e) => e !== null, { label: 'the target entry' });
  await Promise.all([flows.updateEntry(a, y.id, { host: '10.25.1.100' }), flows.updateEntry(b, y.id, { host: '10.25.1.200' })]);
  await Promise.all([a, b].map((d) => ctx.waitFor(async () => (await conflictCount(d)) === 1, { timeoutMs: CONVERGE_MS, intervalMs: 500, label: `${d.name}: the host conflict` })));
  ctx.step('the target vault has an open same-field conflict on "r5 conflicted" on both devices');

  const res = await importExport(a, file, EXPORT_PASS);
  ctx.checkEqual(res, { foldersCreated: 1, entriesCreated: 3, credentialRefsRemapped: 1, credentialRefsCleared: 0 }, 'import_execute_export result');
  const onA = await flows.listEntries(a);
  const byName = (n) => onA.find((e) => e.name === n);
  for (const n of [cred.name, ssh.name, web.name]) ctx.check(byName(n) && byName(n).id !== [cred, ssh, web].find((e) => e.name === n).id, `"${n}" imported with a new id`);
  const importedFolder = (await ui.invoke(a, 'folder_list')).find((f) => f.name === 'R5 Servers');
  ctx.check(importedFolder && byName(ssh.name).folder_id === importedFolder.id && byName(web.name).folder_id === importedFolder.id, 'imported entries sit in the imported folder');
  ctx.checkEqual(byName(ssh.name).credential_id, byName(cred.name).id, 'the credential reference points at the imported credential');
  const full = await storedEntry(a, byName(web.name).id);
  ctx.checkEqual([full.username, full.password], ['ops', 'r5-web-secret'], 'secrets survive export and import');
  await waitForEntryInUi(a, web.name, { folder: importedFolder.name });

  await Promise.all([cred, ssh, web].map((e) => ctx.waitFor(async () => (await flows.listEntries(b)).some((x) => x.name === e.name), { timeoutMs: CONVERGE_MS, intervalMs: 500, label: `r5b: imported "${e.name}"` })));
  ctx.step('the imported entries synced to r5b');
  await Promise.all([a, b].map((d) => ctx.waitFor(async () => (await ui.readSyncState(d)).status?.kind === 'up-to-date', { timeoutMs: CONVERGE_MS, label: `${d.name}: up to date after the import` })));
  ctx.checkEqual([await conflictCount(a), await conflictCount(b)], [1, 1], 'the open conflict is still open on both devices after the import');
  const hosts = (await listConflicts(a)).flatMap((g) => g.items).map((i) => JSON.stringify(i)).join(' ');
  ctx.check(hosts.includes('10.25.1.100') && hosts.includes('10.25.1.200'), 'both conflicting hosts are still offered');
  await ctx.shot(a, 'import-with-open-conflict');
}

export default {
  id: 'resilience',
  title: 'Offline use, reconnect, cached tier, team vaults and export/import',
  scenarios: [
    { id: 'offline-open', title: 'Free, Appwrite cut: the vault opens and edits publish; the lease is confirmed once the link returns', run: offlineOpen },
    { id: 'offline-takeover-reconnect', title: 'Free: B takes over while A is offline; A learns it on reconnect, locks, and loses nothing', run: offlineTakeoverReconnect },
    { id: 'cached-pro-offline', title: 'Pro offline: the cached tier keeps multi-device use; an 8-day-old or future-dated cache falls back to limit 1', run: cachedProOffline },
    { id: 'team-vault-regression', title: 'Team vault syncs between two devices with no personal-sync state; personal sync still works', run: teamVaultRegression },
    { id: 'team-same-account-live', title: 'Team vault: edits, new rows and deletes from another device of the same account arrive live', run: teamVaultSameAccountLive },
    { id: 'team-key-rotation', title: 'After the owner rotates the key, an editor\'s saved copy keeps its key and the vault says to ask an admin', run: teamKeyRotation },
    { id: 'team-offline', title: 'Team vault: linked credentials and folder deletes sync; edits and a delete made with the link cut reach the server after it returns, and after a quit; a delete made meanwhile on the other device arrives', run: teamVaultOffline },
    { id: 'import-export', title: 'Export, then import into another vault: entries arrive on both devices; an open conflict stays open', run: exportAndImport },
  ],
};
