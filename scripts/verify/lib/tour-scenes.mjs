// The scenes of the first-run tour clips, one per step of src/components/onboarding/onboarding-steps.ts
// that shows a video. Each takes (ctx, record, mode) where record(d, fn) records device d while fn(human)
// drives it, and returns when the clip's recording is done. `mode` is the app's light or dark mode; the
// tour shows the clip of the window's own mode. Controls are found by role and accessible name, and every
// region the clip shows comes from a real element's bounds (lib/tour-capture.mjs). Each scene sets up its
// own devices and data, so one failing scene never stops the others.

import fs from 'node:fs';
import path from 'node:path';
import { Users } from 'node-appwrite';
import { adminClient, ensureLocalAppwrite, updateRows } from './backend.mjs';
import { createVault, enterLocalMode, refreshEntries, waitForScreen } from './flows.mjs';
import { launchTourDevice } from './tour-capture.mjs';
import { fillPromo } from './promo-data.mjs';
import { startMockSsh } from './promo-ssh.mjs';
import { ACME, VAULT_PASSWORD, vaultPath, withStores } from './restyle-data.mjs';
import { addTeamMember, addVaultMember, createTeamVault, ensureIdentityKey, openTeamVault } from './team.mjs';
import { conflictCount, waitForEntry } from './sync-flows.mjs';
import { openVaultHere, waitShared } from './scenario-helpers.mjs';
import { scanQr, startScenarioRelay, waitForPairPhase } from './pairing-flows.mjs';
import { scanAndJoin } from './pairing-remote.mjs';
import { invoke, sleep, stubFileDialogs, waitFor } from './ui.mjs';

/** The Vaults panel: the region of every step about vaults and their entries. */
const vaultsPanel = (d) => d.page.locator('[data-sidebar-panel]');
const dialog = (d) => d.page.getByRole('dialog').first();
const button = (scope, name) => scope.getByRole('button', { name, exact: true }).first();
const field = (scope, label) => scope.getByLabel(label).first();
const tree = (d, name) => vaultsPanel(d).getByRole('treeitem', { name, exact: true }).first();
const vaultSection = (d, name) => d.page.getByRole('region', { name, exact: true }).first();
const waitVisible = (locator, timeout = 20_000) => locator.waitFor({ state: 'visible', timeout });

/** The top of the Vaults panel, lined up with the window's right edge. */
const panelTop = (d) => [vaultsPanel(d), { x: 'end', y: 'start' }];

/** The first unlock offers Quick Unlock; the tour's person says Not now. */
async function notNowQuickUnlock(d, u) {
  const notNow = button(dialog(d), 'Not now');
  const shown = await notNow.waitFor({ state: 'visible', timeout: 4_000 }).then(() => true, () => false);
  if (shown) await u.click(notNow, { after: 600 });
}

/** Claude and Codex stand-ins, so the chat area looks as it does with a signed-in provider. */
const standInEnv = (ctx) => ctx.providerStandIns({ claude: ['chat-modes'] }).env;

/** A quiet local-mode device with the filled "Acme Infrastructure" vault open. Returns {d, ids, folders}. */
async function acmeDevice(ctx, name, mode, settings = {}) {
  const d = await launchTourDevice(ctx, name, mode, { env: standInEnv(ctx), settings });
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
    await u.focus(...panelTop(d));
    await u.pause(700);
    await u.click(button(d.page, 'Open or create a vault'));
    await u.click(d.page.getByRole('menuitem', { name: 'New vault...', exact: true }));
    await waitVisible(dialog(d));
    await u.focus(dialog(d));
    await u.click(field(dialog(d), 'Master password'));
    await u.type('harbor-lamp-42', { delay: 75 });
    await u.click(field(dialog(d), 'Confirm password'));
    await u.type('harbor-lamp-42', { delay: 75 });
    await u.click(button(dialog(d), 'Create vault'), { after: 600 });
    await waitVisible(vaultSection(d, 'Personal'));
    await u.focus(...panelTop(d));
    await u.pause(1400);
    await u.click(button(d.page, 'Lock Acme Infrastructure'), { after: 900 });
    await u.pause(700);
    await u.click(button(vaultSection(d, 'Acme Infrastructure'), 'Unlock'), { after: 700 });
    const pw = field(dialog(d), 'Master password');
    await waitVisible(pw);
    await u.focus(dialog(d));
    await u.click(pw);
    await u.type(VAULT_PASSWORD, { delay: 60 });
    await u.press('Enter', { after: 900 });
    await waitVisible(tree(d, 'Production'));
    await notNowQuickUnlock(d, u);
    await u.focus(...panelTop(d));
    await u.pause(1800);
  });
  await ctx.quitDevice(d);
}

async function trustedVaults(ctx, record, mode) {
  const { d } = await acmeDevice(ctx, 'tt', mode);
  const head = vaultSection(d, 'Acme Infrastructure');
  const ask = button(head, 'Agents ask first');
  await record(d, async (u) => {
    // The trust control shows on hover; the clip opens with it already in view.
    await u.offCamera(async () => {
      await u.moveTo(head, { dy: 0.04 });
      await waitVisible(ask);
    });
    await u.focus(...panelTop(d));
    await u.pause(1200);
    await u.click(ask, { after: 700 });
    await waitVisible(dialog(d));
    await u.focus(dialog(d), { y: 'start' });
    await u.pause(2600);
    const pw = field(dialog(d), 'Master password');
    await u.focus([pw, button(dialog(d), 'Trust this vault')], { y: 'end' });
    await u.click(pw);
    await u.type(VAULT_PASSWORD, { delay: 60 });
    await u.click(button(dialog(d), 'Trust this vault'), { after: 900 });
    await waitVisible(button(d.page, 'Trusted. Click to stop trusting this vault.'));
    await u.focus(...panelTop(d));
    await u.pause(2200);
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
    // Opens on the New entry menu: SSH, RDP, VNC, web and the rest.
    await u.offCamera(() => u.click(button(d.page, 'New entry'), { after: 600 }));
    await u.focus(...panelTop(d));
    await u.pause(1400);
    await u.menuItem('SSH');
    await waitVisible(dialog(d));
    const name = dialog(d).getByRole('textbox', { name: /^Name/ }).first();
    await u.focus(name, { x: 'start', y: 'start', pad: 120 });
    await u.click(name);
    await u.type(entry.name);
    await u.click(field(dialog(d), 'Host'));
    await u.type(entry.host, { delay: 70 });
    await u.click(button(dialog(d), 'Credentials'));
    await u.click(field(dialog(d), 'Username'));
    await u.type('deploy');
    await u.click(dialog(d).locator('input[type=password]').first());
    await u.type('Demo-Only-7', { delay: 70 });
    await u.focus(button(dialog(d), 'Create'), { x: 'end', y: 'end' });
    await u.click(button(dialog(d), 'Create'), { after: 900 });
    await waitVisible(tree(d, entry.name));
    await u.focus(tree(d, entry.name), { x: 'end' });
    await u.pause(800);
    const id = await withStores(d, (n, s) => s.entry.getState().entries.find((e) => e.name === n)?.id ?? null, entry.name, { label: 'new entry id' });
    await u.offCamera(() => sleep(100));
    await withMockSsh(ctx, d, id, entry, async () => {
      await u.dblclick(tree(d, entry.name), { after: 300 });
      await waitFor(() => withStores(d, (eid, s) => s.session.getState().sessions.some((x) => x.entryId === eid && x.status === 'connected'), id), { timeoutMs: 30_000, label: 'web-03 connected' });
      await sleep(1200);
    });
    await u.focus(d.page.locator('.xterm-screen').first(), { x: 'start', y: 'start' });
    await u.pause(2600);
  });
  await ctx.quitDevice(d);
}

async function organize(ctx, record, mode) {
  const { d } = await acmeDevice(ctx, 'to', mode);
  await record(d, async (u) => {
    await u.focus(...panelTop(d));
    await u.pause(600);
    await u.click(button(d.page, 'New folder'));
    await waitVisible(dialog(d));
    await u.focus(dialog(d), { y: 'start' });
    await u.click(field(dialog(d), 'Folder name'));
    await u.type('Monitoring');
    await u.press('Enter', { after: 700 });
    await waitVisible(tree(d, 'Monitoring'));
    await u.focus(...panelTop(d));
    await u.click(tree(d, 'Production'));
    await waitVisible(tree(d, 'Grafana'));
    await u.pause(400);
    // A row's menu opens below it; the region starts at the row so all of the menu shows.
    await u.focus(tree(d, 'Grafana'), { y: 'start', pad: 40 });
    await u.rightClick(tree(d, 'Grafana'));
    await u.menuItem('Move to...');
    await waitVisible(dialog(d));
    await u.focus(dialog(d));
    await u.click(button(dialog(d), 'Monitoring'), { after: 500 });
    await u.focus(...panelTop(d));
    await u.click(tree(d, 'Monitoring'));
    await u.pause(600);
    await u.focus(tree(d, 'lb-01'), { y: 'start', pad: 40 });
    await u.rightClick(tree(d, 'lb-01'));
    await u.menuItem('Favorite');
    await u.rightClick(tree(d, 'api-01'));
    await u.menuItem('Favorite');
    await u.focus(...panelTop(d));
    await u.click(button(d.page, 'Show favorites only'), { after: 1300 });
    await u.click(button(d.page, 'Show all entries'), { after: 700 });
    await u.click(d.page.getByRole('textbox', { name: 'Search all open vaults' }));
    await u.type('db-0', { delay: 140, after: 1600 });
    await u.press('Escape', { after: 900 });
  });
  await ctx.quitDevice(d);
}

/** Settings at `page` (its name in the settings nav). */
async function openSettingsAt(d, u, page) {
  await u.click(button(d.page, 'Settings'), { after: 900 });
  const item = button(d.page.locator('[data-cv-settings-nav]'), page);
  // In the tour's short window the nav scrolls, as a person would scroll it, to bring the page's row into view.
  await item.scrollIntoViewIfNeeded();
  await u.click(item, { after: 900 });
}

async function externalAgents(ctx, record, mode) {
  // The app's own start, as a new user sees it: external agents off, Ask for changes.
  const { d } = await acmeDevice(ctx, 'te', mode, { allow_external_agents: undefined, external_agent_mode: undefined });
  const section = d.page.getByRole('heading', { name: 'External agents', exact: true }).first().locator('xpath=ancestor::section[1]');
  const allow = d.page.getByRole('switch', { name: 'Allow external agents' }).first();
  await record(d, async (u) => {
    await u.focus(...panelTop(d));
    await openSettingsAt(d, u, 'Chats and agents');
    await allow.scrollIntoViewIfNeeded();
    await waitVisible(section);
    await u.focus(section, { y: 'start', pad: 24 });
    await u.pause(1400);
    await u.click(allow, { after: 1200 });
    await u.pause(2600);
  });
  await ctx.quitDevice(d);
}

const ALEX = { name: 'Alex Rivera', email: 'alex.rivera@acme.example' };
const SAM = { name: 'Sam Lee', email: 'sam.lee@acme.example' };
const PHONE_NAME = "Alex's iPhone";

async function namedUser(ctx, role, who) {
  const user = await ctx.createUser(role);
  const users = new Users(adminClient());
  await users.updateName({ userId: user.id, name: who.name });
  await users.updateEmail({ userId: user.id, email: who.email });
  await users.updateEmailVerification({ userId: user.id, emailVerification: true });
  await updateRows('user_profiles', { display_name: who.name }, { id: user.id });
  return { ...user, email: who.email };
}

/** The other backend scenes name their users by their own addresses, so scenes never meet in one run; only the phone clip shows an address. */
const as = (who, scene) => ({ ...who, email: who.email.replace('@', `+${scene}@`) });

async function yourPhone(ctx, record, mode) {
  await ensureLocalAppwrite(ctx.step);
  const relay = await startScenarioRelay(ctx);
  const user = await namedUser(ctx, 'pro', ALEX);
  const d = await launchTourDevice(ctx, 'tp', mode, { env: { ...standInEnv(ctx), CONDUIT_DEV_RELAY_URL: relay.url } });
  await ctx.flows.signIn(d, user);
  await createVault(d, vaultPath(d, ACME), VAULT_PASSWORD);
  await waitForScreen(d, 'main');
  await fillPromo(d);
  await sleep(800);
  let phone = null;
  try {
    await record(d, async (u) => {
      await u.focus(...panelTop(d));
      await openSettingsAt(d, u, 'Phone');
      const pair = button(d.page, 'Pair your phone');
      await waitVisible(pair);
      await u.focus(pair, { y: 'start', pad: 120 });
      await u.pause(900);
      await u.click(pair);
      await waitForPairPhase(d, 'showing');
      await u.focus(d.page.getByRole('dialog', { name: 'Pair your phone' }), { y: 'start' });
      await u.pause(2400);
      await u.offCamera(async () => {
        phone = await scanAndJoin(relay.url, { user, qr: await scanQr(d), name: PHONE_NAME });
        await phone.hello();
        await waitForPairPhase(d, 'comparing');
      });
      await u.pause(2200);
      phone.confirm();
      await u.click(button(d.page.getByRole('dialog').last(), 'Codes match'), { after: 300 });
      await u.offCamera(async () => {
        await phone.nextMessage({ timeoutMs: 15_000 });
        await waitForPairPhase(d, 'paired');
      });
      await u.pause(1600);
      await u.click(button(d.page.getByRole('dialog').last(), 'Done'), { after: 900 });
      await u.focus(d.page.getByText(PHONE_NAME, { exact: true }).first(), { y: 'start', pad: 120 });
      await u.pause(2000);
    });
  } finally {
    phone?.close();
    await ctx.quitDevice(d);
  }
}

async function cloudSync(ctx, record, mode) {
  await ensureLocalAppwrite(ctx.step);
  const user = await namedUser(ctx, 'pro', as(ALEX, 'sync'));
  const a = await launchTourDevice(ctx, 'tsa', mode, { env: { ...standInEnv(ctx), CV_HOSTNAME: 'Studio MacBook Pro' } });
  const b = await launchTourDevice(ctx, 'tsb', mode, { env: { CV_HOSTNAME: 'Office iMac' } });
  await Promise.all([ctx.flows.signIn(a, user), ctx.flows.signIn(b, user)]);
  const file = path.join(ctx.cloudDir, `tour-${mode}`, 'Acme Infrastructure.conduit');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await ctx.flows.createVault(a, file, 'tour-sync-password-1');
  const { ids, folders } = await fillPromo(a);
  await waitShared(ctx, file, (rows) => rows.some((r) => r.id === ids.web), 'the demo entries are published');
  await openVaultHere(ctx, b, file, 'tour-sync-password-1');
  await waitForEntry(b, ids.web, (e) => e !== null, { timeoutMs: 60_000, label: 'the entries on the second device' });
  await sleep(1500);
  try {
    await record(a, async (u) => {
      // Opens on the vault's devices in Settings, Sync, so the first frame is already about sync.
      await u.offCamera(() => openSettingsAt(a, u, 'Sync'));
      const devices = dialog(a).getByRole('heading', { name: 'Devices', exact: true }).first().locator('xpath=ancestor::section[1]');
      await devices.scrollIntoViewIfNeeded();
      await u.focus(devices, { y: 'start', pad: 24 });
      await u.pause(4200);
      // Closed with the pointer: a key would leave a focus ring on the Settings button.
      await u.click(button(dialog(a), 'Close'), { after: 600 });
      await u.focus(...panelTop(a));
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
      const banner = a.page.getByRole('status').filter({ hasText: /review/ }).first();
      await waitVisible(banner);
      await u.focus(banner, { x: 'end', y: 'start' });
      await u.pause(900);
      await u.click(button(banner, 'Review'), { after: 900 });
      const review = a.page.getByRole('dialog', { name: 'Review changes' }).first();
      await waitVisible(review);
      await u.focus(review, { x: 'start', y: 'start' });
      await u.pause(900);
      await u.click(review.getByRole('button', { name: /Use this/ }).last(), { after: 1000 });
      await u.pause(900);
      await u.click(button(review, 'Close'), { after: 500 });
      await u.offCamera(async () => {
        await ctx.flows.deleteEntry(b, ids.status);
        await waitForEntry(a, ids.status, (e) => e === null, { timeoutMs: 60_000, label: 'the delete from the other device' });
      });
      await openSettingsAt(a, u, 'Sync');
      await u.click(button(dialog(a), 'Recently deleted'), { after: 900 });
      const deleted = a.page.getByRole('dialog', { name: 'Recently deleted' }).first();
      const list = deleted.locator('[data-cv-deleted-list]').first();
      await waitVisible(list);
      await u.focus(deleted);
      await u.click(list.getByRole('checkbox').first(), { after: 500 });
      await u.click(button(deleted, 'Restore'), { after: 1400 });
      await u.pause(900);
    });
  } finally {
    await ctx.quitDevice(a);
    await ctx.quitDevice(b);
  }
}

const SHARED = 'Acme Shared';

/**
 * A Team admin's device with a personal vault, and Sam Lee in the team with keys ready; `scene` keeps the
 * users apart from the other team scenes. Returns {d, s, team, alex, sam}.
 */
async function teamDevice(ctx, mode, scene) {
  await ensureLocalAppwrite(ctx.step);
  const alex = await namedUser(ctx, 'team', as(ALEX, scene));
  const sam = await namedUser(ctx, 'team', as(SAM, scene));
  const team = await ctx.createTeam(alex, { name: 'Acme IT' });
  await addTeamMember(team, sam, 'member');
  const s = await launchTourDevice(ctx, `${scene}s`, mode);
  await ctx.flows.signIn(s, sam);
  await ensureIdentityKey(s);
  const d = await launchTourDevice(ctx, `${scene}a`, mode, { env: standInEnv(ctx) });
  await ctx.flows.signIn(d, alex);
  await ensureIdentityKey(d);
  await createVault(d, vaultPath(d, ACME), VAULT_PASSWORD);
  await waitForScreen(d, 'main');
  await fillPromo(d);
  await sleep(800);
  return { d, s, team, alex, sam };
}

/** The team device with "Acme Shared" made, opened and Sam an editor in it, all off camera. */
async function sharedVaultDevice(ctx, mode, scene) {
  const state = await teamDevice(ctx, mode, scene);
  const shared = await createTeamVault(state.d, state.team, SHARED, { description: 'Logins the whole IT team uses' });
  await openTeamVault(state.d, shared.id);
  await addVaultMember(state.d, shared.id, state.sam.id, 'editor');
  await waitVisible(vaultSection(state.d, SHARED));
  return { ...state, vaultId: shared.id };
}

async function withTeam(ctx, mode, scene, setup, fn) {
  const state = await setup(ctx, mode, scene);
  try {
    await fn(state);
  } finally {
    await ctx.quitDevice(state.d).catch(() => {});
    await ctx.quitDevice(state.s).catch(() => {});
  }
}

const membersOf = (d) => button(d.page, `Members and access: ${SHARED}`);

async function openMembers(d, u) {
  await u.moveTo(vaultSection(d, SHARED), { dy: 0.04 });
  await u.click(membersOf(d), { after: 800 });
  await waitVisible(dialog(d));
  await u.focus(dialog(d), { x: 'start', y: 'start' });
}

function teamVaults(ctx, record, mode) {
  return withTeam(ctx, mode, 'ttv', teamDevice, async ({ d }) => {
    await record(d, async (u) => {
      // Opens on the Create team vault dialog.
      await u.offCamera(async () => {
        await u.click(button(d.page, 'Open or create a vault'));
        await u.click(d.page.getByRole('menuitem', { name: /^Create team vault/ }).first());
        await waitVisible(dialog(d));
      });
      await u.focus(dialog(d), { y: 'start' });
      await u.pause(900);
      await u.click(field(dialog(d), 'Name'));
      await u.type(SHARED);
      await u.click(field(dialog(d), 'Description'));
      await u.type('Logins the whole IT team uses', { delay: 55 });
      await u.click(button(dialog(d), 'Create vault'), { after: 1200 });
      await waitVisible(vaultSection(d, SHARED));
      await u.focus(...panelTop(d));
      await u.pause(1200);
      await openMembers(d, u);
      await u.click(button(dialog(d), 'Add team member'));
      const member = dialog(d).getByRole('combobox', { name: 'Team member' });
      // The picker puts the address after the name.
      await u.choose(member, (await member.locator('option', { hasText: SAM.name }).first().textContent()).trim());
      await u.choose(dialog(d).getByRole('combobox', { name: 'Role' }), 'Editor');
      await u.click(button(dialog(d), 'Add'), { after: 900 });
      await member.waitFor({ state: 'hidden', timeout: 20_000 });
      await u.pause(2200);
      await u.click(button(dialog(d), 'Done'), { after: 600 });
    });
  });
}

function permissions(ctx, record, mode) {
  return withTeam(ctx, mode, 'ttp', sharedVaultDevice, async ({ d }) => {
    for (const name of ['Finance', 'Servers']) await invoke(d, 'folder_create', { name });
    await refreshEntries(d);
    await sleep(800);
    await record(d, async (u) => {
      // Opens on the vault's Permissions page.
      await u.offCamera(async () => {
        await openMembers(d, u);
        await u.click(button(dialog(d), 'Permissions'), { after: 700 });
      });
      await u.pause(900);
      await u.click(dialog(d).getByRole('button', { name: /^Finance/ }).first(), { after: 600 });
      await u.click(button(dialog(d), 'Add override'));
      await u.choose(dialog(d).getByRole('combobox').nth(0), SAM.name);
      await u.choose(dialog(d).getByRole('combobox').nth(1), 'Viewer');
      await u.click(button(dialog(d), 'Add'), { after: 1200 });
      await waitVisible(dialog(d).getByText('1 override'));
      await u.pause(2000);
      await u.click(button(dialog(d), 'Members'), { after: 1600 });
      await u.click(button(dialog(d), 'Done'), { after: 600 });
    });
  });
}

function auditTrail(ctx, record, mode) {
  return withTeam(ctx, mode, 'tta', sharedVaultDevice, async ({ d, s, vaultId }) => {
    await openTeamVault(s, vaultId);
    const entry = await invoke(s, 'entry_create', { name: 'Firewall admin', entry_type: 'credential', username: 'admin', password: 'Demo-Only-9', credential_type: 'password' });
    await sleep(500);
    await invoke(s, 'entry_update', { id: entry.id, username: 'fw-admin' });
    await sleep(1500);
    const group = (name) => dialog(d).getByRole('radio', { name, exact: true }).first();
    await record(d, async (u) => {
      // Opens on the vault's Activity page.
      await u.offCamera(async () => {
        await openMembers(d, u);
        await u.click(button(dialog(d), 'Activity'), { after: 1800 });
      });
      await u.pause(1800);
      await u.click(group('Entries'), { after: 1700 });
      await u.click(button(dialog(d), 'Event types'), { after: 900 });
      await u.click(d.page.getByRole('menuitemcheckbox', { name: 'Viewed entry', exact: true }).first(), { after: 1500 });
      await u.click(button(dialog(d), 'Event types'), { after: 600 });
      await u.click(group('Permissions'), { after: 1700 });
      await u.click(group('All'), { after: 1800 });
      await u.click(button(dialog(d), 'Done'), { after: 500 });
    });
  });
}

const SCENES = Object.freeze({
  vault,
  'trusted-vaults': trustedVaults,
  connections,
  organize,
  'external-agents': externalAgents,
  'your-phone': yourPhone,
  'cloud-sync': cloudSync,
  'team-vaults': teamVaults,
  permissions,
  'audit-trail': auditTrail,
});
export const TOUR_CLIPS = Object.freeze(Object.keys(SCENES));

/**
 * Runs the scenes of `wanted` (a Set of clip names) in `mode` (dark or light), each on its own devices.
 * recordFor(name) returns record(d, fn) for that clip. A failing scene is reported and the rest still run.
 * Returns the failures as [{name, error}].
 */
export async function runTourScenes(ctx, recordFor, wanted, mode = 'dark') {
  const failures = [];
  for (const name of TOUR_CLIPS) {
    if (!wanted.has(name)) continue;
    try {
      await SCENES[name](ctx, recordFor(name), mode);
    } catch (error) {
      ctx.step(`${name} (${mode}) failed: ${error.stack ?? error}`);
      failures.push({ name, error });
    }
  }
  return failures;
}
