// A team whose plan ends, and comes back: what its owner keeps and what everybody else loses. The
// server steps are the website's own, in its order (handleTeamDissolution, bringTeamBack and
// startTeam in its Stripe webhook).

import crypto from 'node:crypto';
import { db, rows, updateRows } from './backend.mjs';
import { SELECTORS, clickIn } from './selectors.mjs';
import { storedEntry } from './stored-secrets.mjs';
import { openSidebar, openTeamVaultInUi, serverTeamEntries } from './team-flows.mjs';
import { addVaultMember, createTeamVault, ensureIdentityKey, openTeamVault } from './team.mjs';
import { restartDevice } from './trust-flows.mjs';

const ARRIVES_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MENU = '[data-context-menu]';
const OPEN_DIALOG = '[data-dialog-content]';
const MENU_FADE_MS = 400;

function must({ data, error }, what) {
  if (error) throw new Error(`${what}: ${error.code} ${error.message}`);
  return data;
}

const tierId = async (name) => (await rows('tiers', { name }, { columns: 'id' }))[0].id;

/** The profile of someone who pays for a team. */
async function savePlan(user, team, plan) {
  await updateRows('user_profiles', {
    tier_id: await tierId('team'), stripe_subscription_id: plan, subscription_status: 'active',
    subscription_period_end: new Date(Date.now() + 30 * DAY_MS).toISOString(), cancel_at_period_end: false, trial_ends_at: null,
    primary_team_id: team.id,
  }, { id: user.id });
}

/** Members go one by one, each profile before its seat; then the invitations; the plan goes last. */
async function endTeam(team, plan) {
  const free = await tierId('free');
  for (const { user_id: id } of await rows('team_members', { team_id: team.id }, { columns: 'user_id' })) {
    const [own] = await rows('teams', { owner_id: id }, { columns: 'id' });
    await updateRows('user_profiles', {
      tier_id: free, subscription_status: 'canceled', cancel_at_period_end: false, trial_ends_at: null, stripe_subscription_id: null,
      primary_team_id: own?.id ?? null,
    }, { id });
    must(await db().from('team_members').delete().eq('team_id', team.id).eq('user_id', id), 'taking a member out');
  }
  must(await db().from('team_invitations').update({ status: 'expired' }).eq('team_id', team.id).eq('status', 'pending'), 'closing the invitations');
  must(await db().from('teams').update({ stripe_subscription_id: null }).eq('id', team.id).eq('stripe_subscription_id', plan), 'taking the plan off the team');
}

/** The ended team gets the new plan, then its owner gets their seat and the plan. */
async function bringTeamBack(owner, team, plan) {
  const back = must(await db().from('teams').update({ name: team.name, slug: team.slug, stripe_subscription_id: plan, max_seats: 5 })
    .eq('id', team.id).is('stripe_subscription_id', null).select('id, owner_id'), 'bringing the team back');
  if (back?.length !== 1) throw new Error(`the ended team did not come back: ${JSON.stringify(back)}`);
  must(await db().from('team_members').upsert({ team_id: team.id, user_id: owner.id, role: 'admin' }, { onConflict: 'team_id,user_id', ignoreDuplicates: true }), 'seating the owner');
  await savePlan(owner, team, plan);
}

const openVaultIds = async (ctx, device) => (await ctx.ui.invoke(device, 'open_vaults_list')).vaults.map((v) => v.id);
const listedIds = async (ctx, device) => (await ctx.ui.invoke(device, 'team_vault_list')).map((v) => v.id);
const menuText = (device) => device.page.evaluate((css) => document.querySelector(css)?.innerText ?? null, MENU);

/** What the vault menu of the Vaults panel says, opened by its button. */
async function openVaultMenu(ctx, device) {
  await openSidebar(device);
  await clickIn(device, null, SELECTORS.vaultSwitcher);
  return ctx.ui.waitFor(() => menuText(device), { label: `${device.name}: the vault menu` });
}

async function closeVaultMenu(ctx, device) {
  await ctx.ui.pressKey(device, 'Escape');
  await ctx.ui.waitFor(async () => (await menuText(device)) === null, { label: `${device.name}: the vault menu closed` });
}

/** Clicks the vault in the menu, as the user does, and waits until it is open and nothing covers its entries. */
async function openFromVaultMenu(ctx, device, vault) {
  await openVaultMenu(ctx, device);
  await ctx.ui.clickText(device, vault.name, { selector: `${MENU} button, ${MENU} [role="menuitem"]` });
  await ctx.ui.waitFor(async () => (await openVaultIds(ctx, device)).includes(vault.id), { timeoutMs: ARRIVES_MS, label: `${device.name}: "${vault.name}" open` });
  await ctx.ui.waitFor(async () => !(await ctx.ui.exists(device, OPEN_DIALOG)), { label: `${device.name}: the "Open team vault" dialog closed` });
  await ctx.flows.waitForScreen(device, 'main');
}

/** The app's own call to open the vault, which must fail; answers with what the app says. */
async function refusedToOpen(ctx, device, vault) {
  const said = await openTeamVault(device, vault.id).then(() => null, (err) => err.message);
  ctx.check(said !== null, `${device.name} cannot open "${vault.name}"`);
  ctx.check(!(await openVaultIds(ctx, device)).includes(vault.id), `${device.name}: "${vault.name}" is not open`);
  return said;
}

const passwordReads = (ctx, device, id, value) =>
  ctx.waitFor(async () => (await storedEntry(device, id))?.password === value, { timeoutMs: ARRIVES_MS, intervalMs: 500, label: `${device.name} reads the saved password` });

/**
 * A colleague who is a team admin makes two vaults and shares one with the team's owner, as an editor.
 * The plan ends. The owner still has the shared vault, now as its admin, opens it after a restart,
 * reads a saved password and saves a change; the other vault is not theirs. The colleague has neither.
 * With a new plan on the team, the owner still has the vault and opens it.
 */
export async function ownerKeepsVaultsWhenTeamEnds(ctx) {
  const { flows, ui } = ctx;
  const [firstPassword, secondPassword] = [crypto.randomUUID(), crypto.randomUUID()];
  const owner = await ctx.createUser('team');
  const colleague = await ctx.createUser('team');
  const team = await ctx.createTeam(owner, { members: [{ user: colleague, role: 'admin' }] });
  const [{ stripe_subscription_id: plan }] = await ctx.rows('teams', { id: team.id }, { columns: 'stripe_subscription_id' });
  await savePlan(owner, team, plan);
  const [o, c] = await Promise.all([ctx.launchDevice('tr31a'), ctx.launchDevice('tr31b')]);
  await Promise.all([flows.signIn(o, owner), flows.signIn(c, colleague)]);
  await ensureIdentityKey(o);
  const shared = await createTeamVault(c, team, `Shared ${ctx.run.shortId}`);
  const other = await createTeamVault(c, team, `Colleague only ${ctx.run.shortId}`);
  await openTeamVaultInUi(c, shared);
  await addVaultMember(c, shared.id, owner.id, 'editor');
  const entry = await flows.addEntry(c, { name: 'tr31 file server', host: '10.31.0.1', username: 'admin', password: firstPassword });
  await openTeamVaultInUi(o, shared);
  await passwordReads(ctx, o, entry.id, firstPassword);
  ctx.checkEqual((await listedIds(ctx, c)).sort(), [shared.id, other.id].sort(), 'the colleague has both vaults');
  ctx.step('the owner is an editor in the vault a colleague made, both have it open, and the colleague has a second one');

  await endTeam(team, plan);
  const [ended] = await ctx.rows('teams', { id: team.id });
  ctx.checkEqual(ended?.stripe_subscription_id, null, 'the team has no plan');
  ctx.checkEqual(await ctx.rows('team_members', { team_id: team.id }), [], 'nobody is on the team');
  const seats = (await ctx.rows('team_vault_members', { team_vault_id: shared.id })).map((r) => [r.user_id, r.role]);
  ctx.checkEqual(seats, [[owner.id, 'admin']], 'the owner is the only one in the shared vault, as its admin');
  ctx.step('the team ended as the website ends it: members one by one, then the plan');

  const [o2, c2] = await Promise.all([restartDevice(ctx, o), restartDevice(ctx, c)]);
  await ui.waitFor(async () => (await openVaultIds(ctx, o2)).includes(shared.id), { timeoutMs: ARRIVES_MS, label: "the owner's app opens the vault it had open last" });
  await flows.waitForScreen(o2, 'main');
  ctx.checkEqual((await ui.invoke(o2, 'auth_get_state')).profile?.tier?.name, 'free', 'the owner is on Free now');
  ctx.checkEqual(await listedIds(ctx, o2), [shared.id], 'the owner is listed the shared vault and not the other one');
  await flows.lockVault(o2);
  await openFromVaultMenu(ctx, o2, shared);
  await passwordReads(ctx, o2, entry.id, firstPassword);
  await ctx.shot(o2, 'owner-kept-vault');
  ctx.step('after a restart the owner opened the vault from the vault menu and read the saved password');

  await flows.updateEntry(o2, entry.id, { host: '10.31.0.2', password: secondPassword });
  await ctx.waitFor(async () => (await serverTeamEntries(shared.id)).find((e) => e.id === entry.id)?.host === '10.31.0.2', { timeoutMs: ARRIVES_MS, intervalMs: 500, label: "the owner's change on the server" });
  ctx.step("the owner's change is on the server");

  ctx.step(`the owner cannot open the vault they were never in: ${await refusedToOpen(ctx, o2, other)}`);
  ctx.check(!(await openVaultMenu(ctx, o2)).includes(other.name), "the owner's vault menu does not name it");
  await closeVaultMenu(ctx, o2);

  await flows.waitForScreen(c2, 'hub');
  ctx.checkEqual(await listedIds(ctx, c2), [], 'the colleague is listed no team vault');
  const menu = await openVaultMenu(ctx, c2);
  ctx.check(!menu.includes(shared.name) && !menu.includes(other.name), `the colleague's vault menu names neither vault: ${JSON.stringify(menu)}`);
  await ctx.sleep(MENU_FADE_MS);
  await ctx.shot(c2, 'colleague-has-no-vault');
  await closeVaultMenu(ctx, c2);
  for (const vault of [shared, other]) ctx.step(`the colleague cannot open "${vault.name}": ${await refusedToOpen(ctx, c2, vault)}`);
  const asColleague = await ctx.userDb(colleague);
  for (const [table, column] of [['team_vaults', 'id'], ['vault_key_wraps', 'team_vault_id'], ['vault_entries', 'vault_id']]) {
    ctx.checkEqual(must(await asColleague.from(table).select('*').in(column, [shared.id, other.id]), table), [], `the server gives the colleague no ${table} of them`);
  }

  await bringTeamBack(owner, team, `${plan}-again`);
  const o3 = await restartDevice(ctx, o2);
  await ui.waitFor(async () => (await openVaultIds(ctx, o3)).includes(shared.id), { timeoutMs: ARRIVES_MS, label: "the owner's app opens the vault after the restart" });
  ctx.checkEqual((await ui.invoke(o3, 'auth_get_state')).profile?.is_team_member, true, 'the owner is on the team again');
  await flows.lockVault(o3);
  await openFromVaultMenu(ctx, o3, shared);
  await passwordReads(ctx, o3, entry.id, secondPassword);
  await ctx.shot(o3, 'owner-back-on-the-team');
  // Everyone on a running team reads the names of all its vaults.
  await refusedToOpen(ctx, o3, other);
  ctx.step('the team has a plan again: the vault is still there, opens, and holds the change, and the other one still does not open');
}
