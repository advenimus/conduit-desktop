// The scenes of the first-run tour videos, one per step with a video in
// src/components/onboarding/onboarding-steps.ts. Each takes (ctx, record, mode) where record(d, fn) records
// device d while fn(human) drives it, and returns when the clip's recording is done. `mode` is the app's
// light or dark mode; the tour shows the clip of the window's own mode.

import fs from 'node:fs';
import path from 'node:path';
import { Users } from 'node-appwrite';
import { adminClient, ensureLocalAppwrite, updateRows } from './backend.mjs';
import { createVault, enterLocalMode, refreshEntries, waitForScreen } from './flows.mjs';
import { launchTourDevice } from './tour-capture.mjs';
import { fillPromo } from './promo-data.mjs';
import { startMockSsh } from './promo-ssh.mjs';
import { ACME, VAULT_PASSWORD, vaultPath, withStores } from './restyle-data.mjs';
import { addTeamMember, ensureIdentityKey, openTeamVault } from './team.mjs';
import { conflictCount, waitForEntry } from './sync-flows.mjs';
import { openVaultHere, waitShared } from './scenario-helpers.mjs';
import { invoke, sleep, stubFileDialogs, waitFor } from './ui.mjs';

const PANEL = '[data-sidebar-panel]';
const DIALOG = '[role=dialog]';
// The top of the Vaults panel, where the vault rows and their first entries are.
const PANEL_TOP = Object.freeze({ x: 992, y: 0, w: 288, h: 300 });

const tree = (d, name) => d.page.locator(PANEL).getByText(name, { exact: true }).first();
/** An activity group in the open dialog: a segment of the Event group control, picked by its label. */
const groupIn = (d, name) => d.page.locator(`${DIALOG} [role=radiogroup] [role=radio]`).filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) }).first();
/** A type in the open Event types menu (a popover outside the dialog), picked by its label. */
const typeIn = (d, name) => d.page.locator('[role=menu] [role=menuitemcheckbox]').filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) }).first();
const inDialog = (d, name) => d.page.locator(`${DIALOG} button`).filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) }).first();
/** The top-left `w` x `h` of the open dialog, where a form's fields are. */
async function dialogCorner(d, w, h) {
  const box = await d.page.locator(DIALOG).first().boundingBox();
  return { x: box.x, y: box.y, w: Math.min(w, box.width), h: Math.min(h, box.height) };
}
const waitVisible = (locator, timeout = 20_000) => locator.waitFor({ state: 'visible', timeout });

/** The first unlock offers Touch ID; the tour's person says Not now. */
async function notNowQuickUnlock(d, u) {
  const notNow = d.page.locator(`${DIALOG} button`).filter({ hasText: /^\s*Not Now\s*$/i }).first();
  const shown = await notNow.waitFor({ state: 'visible', timeout: 4_000 }).then(() => true, () => false);
  if (shown) await u.click(notNow, { after: 600 });
}

/** Claude and Codex stand-ins, so the chat area looks as it does with a signed-in provider. */
const standInEnv = (ctx) => ctx.providerStandIns({ claude: ['chat-modes'] }).env;

/** A quiet local-mode device with the filled "Acme Infrastructure" vault open. Returns {d, ids, folders}. */
async function acmeDevice(ctx, name, mode) {
  const d = await launchTourDevice(ctx, name, mode, { env: standInEnv(ctx) });
  await enterLocalMode(d);
  await createVault(d, vaultPath(d, ACME), VAULT_PASSWORD);
  await waitForScreen(d, 'main');
  const filled = await fillPromo(d);
  await sleep(800);
  return { d, ...filled };
}

async function vault(ctx, record, mode) {
  const { d } = await acmeDevice(ctx, 'tv', mode);
  await stubFileDialogs(d, vaultPath(d, 'Personal'));
  await record(d, async (u) => {
    await u.pause(700);
    await u.focus(PANEL_TOP, { minW: 700, ms: 900 });
    await u.click('button[title="Open or create a vault"]');
    await u.click(d.page.getByText('New vault...', { exact: true }));
    await waitVisible(d.page.locator(DIALOG));
    await u.focus(DIALOG, { pad: 30, minW: 560 });
    await u.click(`${DIALOG} input[placeholder="Enter master password"]`);
    await u.type('harbor-lamp-42', { delay: 75 });
    await u.click(`${DIALOG} input[placeholder="Confirm master password"]`);
    await u.type('harbor-lamp-42', { delay: 75 });
    await u.click(inDialog(d, 'Create vault'), { after: 600 });
    await waitVisible(tree(d, 'Personal'));
    await u.focus(PANEL_TOP, { minW: 640 });
    await u.pause(1400);
    await u.click('button[aria-label="Lock Acme Infrastructure"]', { after: 900 });
    await u.pause(700);
    const unlock = d.page.locator('[data-cv-vault-section]').filter({ hasText: 'Acme Infrastructure' }).getByText('Unlock', { exact: true }).first();
    await u.click(unlock, { after: 700 });
    const pw = d.page.locator(`${DIALOG} input[type=password]`).first();
    await waitVisible(pw);
    await u.focus(DIALOG, { pad: 30, minW: 560 });
    await u.click(pw);
    await u.type(VAULT_PASSWORD, { delay: 60 });
    await u.press('Enter', { after: 900 });
    await waitVisible(tree(d, 'Production'));
    await notNowQuickUnlock(d, u);
    await u.focus(PANEL_TOP, { minW: 640 });
    await u.pause(1800);
  });
  await ctx.quitDevice(d);
}

/** Points entry `id` at a local mock SSH server for as long as `fn` runs, then puts its address back. */
async function withMockSsh(ctx, d, id, entry, fn) {
  const server = await startMockSsh(ctx.run, {
    host: entry.name,
    motd: 'Welcome to Ubuntu 24.04.2 LTS (GNU/Linux 6.8.0-52-generic x86_64)\r\n\r\n  System load:  0.08               Processes:             112\r\n  Usage of /:   23.9% of 58.1GB    Users logged in:       0\r\n  Memory usage: 18%                IPv4 address for eth0: ' + entry.host,
    history: [{ cmd: 'uptime', out: ' 09:41:07 up 12 days,  3:02,  1 user,  load average: 0.08, 0.05, 0.01' }],
  });
  server.trustOn(d);
  await invoke(d, 'entry_update', { id, host: '127.0.0.1', port: server.port });
  await refreshEntries(d);
  try {
    return await fn();
  } finally {
    await invoke(d, 'entry_update', { id, host: entry.host, port: 22 });
    await refreshEntries(d);
  }
}

async function connections(ctx, record, mode) {
  const { d } = await acmeDevice(ctx, 'tc', mode);
  const entry = { name: 'web-03', host: '10.0.10.13' };
  await record(d, async (u) => {
    await u.pause(600);
    await u.focus(PANEL_TOP, { minW: 700, ms: 800 });
    await u.click('button[title^="New entry"]');
    await u.menuItem('SSH');
    await waitVisible(d.page.locator(DIALOG));
    await u.focus(await dialogCorner(d, 640, 300), { pad: 10, minW: 600 });
    await u.click(`${DIALOG} input[placeholder="Production server"]`);
    await u.type(entry.name);
    await u.click(`${DIALOG} input[placeholder="192.168.1.1"]`);
    await u.type(entry.host, { delay: 70 });
    await u.click(inDialog(d, 'Credentials'));
    const fields = d.page.locator(`${DIALOG} input`);
    await u.click(fields.nth(0));
    await u.type('deploy');
    await u.click(d.page.locator(`${DIALOG} input[type=password]`).first());
    await u.type('Demo-Only-7', { delay: 70 });
    await u.focus(DIALOG, { pad: 20, minW: 780 });
    await u.click(inDialog(d, 'Create'), { after: 900 });
    await waitVisible(tree(d, entry.name));
    await u.focus(PANEL_TOP, { minW: 640 });
    await u.pause(800);
    const id = await withStores(d, (name, s) => s.entry.getState().entries.find((e) => e.name === name)?.id ?? null, entry.name, { label: 'new entry id' });
    await u.offCamera(() => sleep(100));
    await withMockSsh(ctx, d, id, entry, async () => {
      await u.dblclick(tree(d, entry.name), { after: 300 });
      await u.focus(null, { ms: 900 });
      await waitFor(() => withStores(d, (eid, s) => s.session.getState().sessions.some((x) => x.entryId === eid && x.status === 'connected'), id), { timeoutMs: 30_000, label: 'web-03 connected' });
      await sleep(1200);
    });
    await u.focus({ x: 272, y: 0, w: 720, h: 405 }, { ms: 900 });
    await u.pause(2600);
  });
  await ctx.quitDevice(d);
}

async function organize(ctx, record, mode) {
  const { d } = await acmeDevice(ctx, 'to', mode);
  await record(d, async (u) => {
    await u.pause(600);
    await u.focus(PANEL_TOP, { minW: 640, ms: 800 });
    await u.click('button[title^="New folder"]');
    await waitVisible(d.page.locator(DIALOG));
    await u.focus(DIALOG, { pad: 30, minW: 620 });
    await u.click(d.page.locator(`${DIALOG} input`).first());
    await u.type('Monitoring');
    await u.press('Enter', { after: 700 });
    await waitVisible(tree(d, 'Monitoring'));
    await u.focus(PANEL_TOP, { minW: 640 });
    await u.click(tree(d, 'Production'));
    await waitVisible(tree(d, 'Grafana'));
    await u.pause(400);
    await u.rightClick(tree(d, 'Grafana'));
    await u.menuItem('Move to...');
    await u.pause(500);
    if (await d.page.locator(DIALOG).isVisible().catch(() => false)) {
      await u.click(d.page.locator(DIALOG).getByText('Monitoring', { exact: true }).first());
      const move = d.page.locator(`${DIALOG} button`).filter({ hasText: /^\s*Move/ }).first();
      if (await move.isVisible().catch(() => false)) await u.click(move);
    } else {
      await u.menuItem('Monitoring');
    }
    await u.pause(500);
    await u.click(tree(d, 'Monitoring'));
    await u.pause(600);
    await u.rightClick(tree(d, 'lb-01'));
    await u.menuItem('Favorite');
    await u.rightClick(tree(d, 'api-01'));
    await u.menuItem('Favorite');
    await u.click('button[title="Show favorites only"]', { after: 1300 });
    await u.click('button[title="Show all entries"]', { after: 700 });
    await u.click(`${PANEL} input[placeholder^="Search"]`);
    await u.type('db-0', { delay: 140, after: 1600 });
    await u.press('Escape', { after: 900 });
  });
  await ctx.quitDevice(d);
}

const ALEX = { name: 'Alex Rivera', email: 'alex.rivera@acme.example' };
const SAM = { name: 'Sam Lee', email: 'sam.lee@acme.example' };
// The sync clip's Pro user and the team clips' admin are two users of one run, so two addresses.
const ALEX_TEAM = { name: ALEX.name, email: 'a.rivera@acme.example' };

async function namedUser(ctx, role, who) {
  const user = await ctx.createUser(role);
  const users = new Users(adminClient());
  await users.updateName({ userId: user.id, name: who.name });
  await users.updateEmail({ userId: user.id, email: who.email });
  await users.updateEmailVerification({ userId: user.id, emailVerification: true });
  await updateRows('user_profiles', { display_name: who.name }, { id: user.id });
  return { ...user, email: who.email };
}

async function cloudSync(ctx, record, mode) {
  await ensureLocalAppwrite(ctx.step);
  const user = await namedUser(ctx, 'pro', ALEX);
  const a = await launchTourDevice(ctx, 'tsa', mode, { env: { ...standInEnv(ctx), CV_HOSTNAME: 'Studio MacBook Pro' } });
  const b = await launchTourDevice(ctx, 'tsb', mode, { env: { CV_HOSTNAME: 'Office iMac' } });
  await Promise.all([ctx.flows.signIn(a, user), ctx.flows.signIn(b, user)]);
  fs.mkdirSync(path.join(ctx.cloudDir, 'tour'), { recursive: true });
  const file = path.join(ctx.cloudDir, 'tour', 'Acme Infrastructure.conduit');
  await ctx.flows.createVault(a, file, 'tour-sync-password-1');
  const { ids, folders } = await fillPromo(a);
  await waitShared(ctx, file, (rows) => rows.some((r) => r.id === ids.web), 'the demo entries are published');
  await openVaultHere(ctx, b, file, 'tour-sync-password-1');
  await waitForEntry(b, ids.web, (e) => e !== null, { timeoutMs: 60_000, label: 'the entries on the second device' });
  await sleep(1500);
  await record(a, async (u) => {
    await u.pause(500);
    await u.focus(PANEL_TOP, { minW: 640, ms: 800 });
    await u.click(tree(a, 'Production'));
    await u.pause(900);
    await u.offCamera(async () => {
      await invoke(b, 'entry_create', { name: 'web-04', entry_type: 'ssh', host: '10.0.10.15', port: 22, username: 'deploy', folder_id: folders.Production });
      await waitVisible(tree(a, 'web-04'), 60_000);
      await sleep(300);
    });
    await u.moveTo(tree(a, 'web-04'), { ms: 700 });
    await u.pause(1800);
    await u.offCamera(async () => {
      await Promise.all([ctx.flows.updateEntry(a, ids.db, { host: '10.0.20.40' }), ctx.flows.updateEntry(b, ids.db, { host: '10.0.20.44' })]);
      await waitFor(async () => (await conflictCount(a)) === 1, { timeoutMs: 60_000, intervalMs: 500, label: 'one change to review' });
      await sleep(600);
    });
    const banner = a.page.locator('[role=status]').filter({ hasText: /review/ }).first();
    await waitVisible(banner);
    await u.focus(banner, { pad: 30, minW: 640, ms: 800 });
    await u.pause(900);
    const review = a.page.locator('button').filter({ hasText: /^\s*Review\s*$/ }).first();
    await u.click(review, { after: 900 });
    await waitVisible(a.page.locator('[aria-label="Review changes"]'));
    await u.focus('[aria-label="Review changes"]', { pad: 10, minW: 600 });
    await u.pause(900);
    await u.click(a.page.locator('[aria-label="Review changes"] button').filter({ hasText: /Use this/ }).last(), { after: 1000 });
    await u.pause(900);
    await u.press('Escape', { after: 500 });
    await u.offCamera(async () => {
      await ctx.flows.deleteEntry(b, ids.status);
      await waitForEntry(a, ids.status, (e) => e === null, { timeoutMs: 60_000, label: 'the delete from the other device' });
    });
    await u.focus(null, { ms: 600 });
    await u.click('button[title^="Settings"]', { after: 900 });
    await u.click(a.page.locator('[data-cv-settings-nav] button').filter({ hasText: /^\s*Sync\s*$/ }).first(), { after: 900 });
    await u.click(a.page.locator(`${DIALOG} button`).filter({ hasText: /^\s*Recently deleted\s*$/ }).first(), { after: 900 });
    const panel = a.page.locator('[data-cv-deleted-list]').first();
    await waitVisible(panel);
    await u.focus(panel, { pad: 60, minW: 700 });
    await u.click(a.page.locator('[data-cv-deleted-list] label').first(), { after: 500 });
    await u.click(a.page.locator(`${DIALOG} button`).filter({ hasText: /^\s*Restore/ }).last(), { after: 1400 });
    await u.pause(900);
  });
  await ctx.quitDevice(a);
  await ctx.quitDevice(b);
}

/** A Team admin's device with a personal vault and Sam Lee in the team, keys ready. Returns {d, team, sam}. */
async function teamDevice(ctx, mode) {
  await ensureLocalAppwrite(ctx.step);
  const alex = await namedUser(ctx, 'team', ALEX_TEAM);
  const sam = await namedUser(ctx, 'team', SAM);
  const team = await ctx.createTeam(alex, { name: 'Acme IT' });
  await addTeamMember(team, sam, 'member');
  const s = await launchTourDevice(ctx, 'tts', mode);
  await ctx.flows.signIn(s, sam);
  await ensureIdentityKey(s);
  const d = await launchTourDevice(ctx, 'tta', mode, { env: standInEnv(ctx) });
  await ctx.flows.signIn(d, alex);
  await ensureIdentityKey(d);
  await createVault(d, vaultPath(d, ACME), VAULT_PASSWORD);
  await waitForScreen(d, 'main');
  await fillPromo(d);
  await sleep(800);
  return { d, s, team, alex, sam };
}

const SHARED = 'Acme Shared';
const membersButton = `button[aria-label="Members and access: ${SHARED}"]`;
const sharedHead = `[data-cv-vault-section][data-cv-vault-name="${SHARED}"] [data-cv-vault-head]`;

async function teamVaults(ctx, record, state) {
  const { d } = state;
  await record(d, async (u) => {
    await u.pause(600);
    await u.focus(PANEL_TOP, { minW: 700, ms: 800 });
    await u.click('button[title="Open or create a vault"]');
    await u.click(d.page.locator('[role=menu]').getByText('Create team vault', { exact: false }).first());
    await waitVisible(d.page.locator(DIALOG));
    await u.focus(DIALOG, { pad: 30, minW: 600 });
    await u.click(`${DIALOG} input[placeholder^="e.g."]`);
    await u.type(SHARED);
    await u.click(`${DIALOG} input[placeholder^="Brief description"]`);
    await u.type('Logins the whole IT team uses', { delay: 55 });
    await u.click(inDialog(d, 'Create vault'), { after: 1200 });
    await waitVisible(d.page.locator(sharedHead));
    await u.focus(PANEL_TOP, { minW: 640 });
    await u.pause(1200);
    await u.moveTo(sharedHead);
    await u.click(membersButton, { after: 900 });
    await waitVisible(d.page.locator(DIALOG));
    await u.focus(DIALOG, { pad: 20, minW: 900 });
    await u.click(inDialog(d, 'Add team member'));
    await u.choose(`${DIALOG} select >> nth=0`, SAM.name);
    await u.choose(`${DIALOG} select >> nth=1`, 'Editor');
    await u.click(inDialog(d, 'Add'), { after: 900 });
    await waitVisible(d.page.locator(DIALOG).getByText(SAM.email));
    await u.pause(2200);
    await u.click(inDialog(d, 'Done'), { after: 600 });
  });
  const vaultId = await withStores(d, (_, s) => s.vault.getState().teamVaultId ?? null, null, { label: 'team vault id' });
  state.vaultId = vaultId;
}

async function permissions(ctx, record, state) {
  const { d } = state;
  for (const name of ['Finance', 'Servers']) await invoke(d, 'folder_create', { name });
  await refreshEntries(d);
  await sleep(800);
  await record(d, async (u) => {
    await u.pause(500);
    await u.focus(PANEL_TOP, { minW: 640, ms: 700 });
    await u.moveTo(sharedHead);
    await u.click(membersButton, { after: 800 });
    await waitVisible(d.page.locator(DIALOG));
    await u.focus(DIALOG, { pad: 20, minW: 900 });
    await u.click(inDialog(d, 'Permissions'), { after: 700 });
    await u.click(d.page.locator(`${DIALOG} button`).filter({ hasText: /^\s*Finance/ }).first(), { after: 600 });
    await u.click(inDialog(d, 'Add override'));
    await u.choose(`${DIALOG} select >> nth=0`, SAM.name);
    await u.choose(`${DIALOG} select >> nth=1`, 'Viewer');
    await u.click(inDialog(d, 'Add'), { after: 1200 });
    await waitVisible(d.page.locator(DIALOG).getByText('1 override'));
    await u.pause(2000);
    await u.click(inDialog(d, 'Members'), { after: 1600 });
    await u.click(inDialog(d, 'Done'), { after: 600 });
  });
}

async function auditTrail(ctx, record, state) {
  const { d, s } = state;
  await openTeamVault(s, state.vaultId);
  const entry = await invoke(s, 'entry_create', { name: 'Firewall admin', entry_type: 'credential', username: 'admin', password: 'Demo-Only-9', credential_type: 'password' });
  await sleep(500);
  await invoke(s, 'entry_update', { id: entry.id, username: 'fw-admin' });
  await sleep(1500);
  await record(d, async (u) => {
    await u.pause(500);
    await u.focus(PANEL_TOP, { minW: 640, ms: 700 });
    await u.moveTo(sharedHead);
    await u.click(membersButton, { after: 800 });
    await waitVisible(d.page.locator(DIALOG));
    await u.focus(DIALOG, { pad: 20, minW: 900 });
    await u.click(inDialog(d, 'Activity'), { after: 1800 });
    await u.moveTo(d.page.locator(`${DIALOG} [role=radiogroup]`).first(), { ms: 800 });
    await u.pause(1200);
    await u.click(groupIn(d, 'Entries'), { after: 1700 });
    await u.click(inDialog(d, 'Event types'), { after: 900 });
    await u.click(typeIn(d, 'Viewed entry'), { after: 1500 });
    await d.page.keyboard.press('Escape');
    await u.pause(600);
    await u.click(groupIn(d, 'Permissions'), { after: 1700 });
    await u.click(groupIn(d, 'All'), { after: 1800 });
    await u.click(inDialog(d, 'Done'), { after: 500 });
  });
}

export const TOUR_CLIPS = Object.freeze(['vault', 'connections', 'organize', 'cloud-sync', 'team-vaults', 'permissions', 'audit-trail']);
const SOLO = { vault, connections, organize, 'cloud-sync': cloudSync };
const TEAM = ['team-vaults', 'permissions', 'audit-trail'];

/**
 * Runs the scenes of `wanted` (a Set of clip names) in `mode` (dark or light). recordFor(name) returns
 * record(d, fn) for that clip. The team clips build on each other (the vault, then its permissions, then
 * its activity), so asking for a later one also runs the earlier ones.
 */
export async function runTourScenes(ctx, recordFor, wanted, mode = 'dark') {
  for (const name of Object.keys(SOLO)) {
    if (wanted.has(name)) await SOLO[name](ctx, recordFor(name), mode);
  }
  const last = Math.max(...TEAM.map((n, i) => (wanted.has(n) ? i : -1)));
  if (last < 0) return;
  const state = await teamDevice(ctx, mode);
  try {
    await teamVaults(ctx, recordFor('team-vaults'), state);
    if (last >= 1) await permissions(ctx, recordFor('permissions'), state);
    if (last >= 2) await auditTrail(ctx, recordFor('audit-trail'), state);
  } finally {
    await ctx.quitDevice(state.d).catch(() => {});
    await ctx.quitDevice(state.s).catch(() => {});
  }
}
