// Team admin control of agent trust: a team admin and a member on two devices, a team vault the
// member opens, and the team's Agent trust switch (teams.agent_trust_allowed, changed only through
// set_team_agent_trust). The member trusts the vault only once the admin allows it, and the trust
// ends when the admin turns it off.

import { cancelSettings, openSettings } from './settings-flows.mjs';
import { openTeamVaultInUi } from './team-flows.mjs';
import { addVaultMember, createTeamVault, ensureIdentityKey } from './team.mjs';
import { closeToTray, reopenFromTray } from './trust-flows.mjs';

const TEAM_NEEDS_ADMIN = 'A team vault can be trusted only when a team admin allows it.';
const NOT_ADMIN = 'Only a team admin can change agent trust for the team.';
const TRUST_DIALOG = '[data-cv-trust-dialog]';
const TEAM_SWITCH = '[data-cv-team-agent-trust] [role="switch"]';

const section = (vaultId) => `[data-cv-vault-section][data-vault-id="${vaultId}"]`;
const trustMark = (device, vaultId) =>
  device.page.evaluate((sel) => document.querySelector(`${sel} [data-cv-vault-trust]`)?.getAttribute('data-cv-vault-trust') ?? null, section(vaultId));

async function signedIn(ctx, user, name) {
  const device = await ctx.launchDevice(name);
  await ctx.flows.waitForScreen(device, 'auth');
  await ctx.flows.signIn(device, user);
  return device;
}

/**
 * A team with an admin and a member, each signed in on a device, and a team vault the admin made
 * and gave the member; both have it open in the window.
 */
export async function teamVaultWorld(ctx, [adminName, memberName]) {
  const { ui } = ctx;
  const admin = await ctx.createUser('team');
  const member = await ctx.createUser('team');
  const team = await ctx.createTeam(admin, { members: [{ user: member, role: 'member' }] });
  const a = await signedIn(ctx, admin, adminName);
  const m = await signedIn(ctx, member, memberName);
  await ensureIdentityKey(m);
  const vault = await createTeamVault(a, team, `Trust team ${ctx.run.shortId}`);
  await openTeamVaultInUi(a, vault);
  await addVaultMember(a, vault.id, member.id, 'editor');
  await ui.invoke(m, 'auth_refresh').catch(() => null);
  await openTeamVaultInUi(m, vault);
  ctx.step(`${adminName} (team admin) made team vault "${vault.name}" and gave it to ${memberName} (member), who opened it`);
  return { admin, member, team, vault, a, m };
}

async function serverAllows(ctx, team) {
  const [row] = await ctx.rows('teams', { id: team.id }, { columns: 'agent_trust_allowed' });
  return row?.agent_trust_allowed === true;
}

/** Waits until the team audit log's agent trust rows, oldest first, are `expected` ([action, actor email]). */
async function expectTrustAudit(ctx, team, expected, label) {
  const read = async () => {
    const rows = await ctx.rows('vault_audit_log', { team_id: team.id }, { order: { column: 'created_at' } });
    return rows.filter((r) => /trust/.test(r.action)).map((r) => [r.action, r.actor_email]);
  };
  const want = JSON.stringify(expected);
  await ctx.ui.waitFor(async () => JSON.stringify(await read()) === want, { timeoutMs: 30_000, label }).catch(() => null);
  ctx.checkEqual(await read(), expected, label);
}

/** The admin turns Agent trust on or off with the switch in Settings, Team. */
async function adminSwitches(ctx, device, on) {
  const { ui } = ctx;
  await openSettings(device, 'team');
  const state = () => device.page.evaluate((sel) => document.querySelector(sel)?.getAttribute('aria-checked') ?? null, TEAM_SWITCH);
  // The tab shows the team it already had, then the one it reads again as it opens.
  await ui.waitFor(async () => (await state()) === String(!on), { label: `the Agent trust switch in Settings, Team showing ${on ? 'off' : 'on'}` });
  await ui.clickSelector(device, TEAM_SWITCH);
  await ui.waitFor(async () => (await state()) === String(on), { label: `the switch shows ${on ? 'on' : 'off'}` });
  await ctx.shot(device, on ? 'admin-allows-agent-trust' : 'admin-blocks-agent-trust');
  await cancelSettings(device);
}

/** The member's grant through the dialog: the warning, no password, Trust this vault. */
async function memberTrusts(ctx, m, vault) {
  const { ui } = ctx;
  await ui.waitFor(async () => (await trustMark(m, vault.id)) === 'untrusted', { label: 'Not trusted on the team vault' });
  await m.page.hover(`${section(vault.id)} [data-cv-vault-head]`);
  await ui.clickSelector(m, `${section(vault.id)} [data-cv-vault-trust="untrusted"] button`);
  const warning = await ui.waitFor(() => m.page.evaluate((sel) => document.querySelector(sel)?.innerText ?? null, TRUST_DIALOG), { label: 'the trust dialog' });
  for (const line of [`Let agents use ${vault.name}?`, "Your team admin allows agent trust for this team's vaults", 'Anyone using this computer while Conduit runs can see its passwords', 'a team admin turns agent trust off']) {
    ctx.check(warning.includes(line), `the warning says: ${line}`);
  }
  ctx.checkEqual(await ui.exists(m, `${TRUST_DIALOG} input[type="password"]`), false, 'the dialog asks for no password: a team vault has none');
  await ctx.shot(m, 'team-trust-dialog');
  await ui.clickText(m, 'Trust this vault', { exact: true, selector: `${TRUST_DIALOG} button` });
  await ui.waitFor(async () => !(await ui.exists(m, TRUST_DIALOG)) && (await trustMark(m, vault.id)) === 'trusted', { label: 'the Trusted badge on the team vault' });
}

/**
 * While the team admin has not allowed agent trust, the member's team vault offers no trust link and
 * a grant is refused, and the member cannot turn the setting on. Once the admin turns it on in
 * Settings, Team, the member trusts the vault with the warning and no password. Both the switch and
 * the grant go to the team audit log.
 */
export async function teamVaultNeedsAdmin(ctx) {
  const { ui } = ctx;
  const { admin, member, team, vault, a, m } = await teamVaultWorld(ctx, ['tr12a', 'tr12b']);
  ctx.checkEqual(await serverAllows(ctx, team), false, 'a new team does not allow agent trust');
  ctx.checkEqual(await ui.invoke(m, 'team_trust_allowed_vaults'), [], 'the member reads that no team vault allows agent trust');
  await ui.waitFor(async () => (await trustMark(m, vault.id)) === '', { label: 'no trust link on the team vault' });
  const refused = await ui.invokeResult(m, 'vault_trust_grant', { vaultId: vault.id });
  ctx.check(!refused.ok && String(refused.error).includes(TEAM_NEEDS_ADMIN), `a grant is refused: ${refused.error}`);
  ctx.checkEqual(await ui.invoke(m, 'vault_trust_list'), [], 'nothing is trusted');
  await ctx.shot(m, 'team-vault-no-trust-link');
  ctx.step('agent trust off: no trust link, and a grant is refused');

  const memberSet = await ui.invokeResult(m, 'team_agent_trust_set', { teamId: team.id, allowed: true });
  ctx.check(!memberSet.ok && String(memberSet.error).includes(NOT_ADMIN), `the member cannot turn agent trust on: ${memberSet.error}`);
  const asMember = await ctx.userDb(member);
  await asMember.from('teams').update({ agent_trust_allowed: true }).eq('id', team.id);
  const asAdmin = await ctx.userDb(admin);
  const direct = await asAdmin.from('teams').update({ agent_trust_allowed: true }).eq('id', team.id);
  ctx.check(direct.error?.code === '42501', `even the admin cannot set it with a row update: ${JSON.stringify(direct.error)}`);
  ctx.checkEqual(await serverAllows(ctx, team), false, 'the server still does not allow agent trust');
  ctx.step('the server refuses the member, and a direct row update from anyone');

  await adminSwitches(ctx, a, true);
  ctx.checkEqual(await serverAllows(ctx, team), true, 'the server now allows agent trust for the team');
  ctx.checkEqual(await ui.invoke(m, 'team_trust_allowed_vaults'), [vault.id], "the member's app reads that the team vault allows agent trust");
  await memberTrusts(ctx, m, vault);
  ctx.checkEqual((await ui.invoke(m, 'vault_trust_list')).map((r) => [r.vaultId, r.kind, r.path]), [[vault.id, 'team', null]], 'the team vault is trusted on the member computer');
  await ctx.shot(m, 'team-vault-trusted');
  await expectTrustAudit(ctx, team, [['agent_trust_allowed', admin.email], ['vault_trust_granted', member.email]], 'the team audit log has the switch and the grant, each with who did it');
  ctx.step('the admin turned agent trust on; the member trusted the team vault with no password; both are in the team audit log');
}

/**
 * A trusted team vault stays open when the member closes the window. When the team admin turns agent
 * trust off, the member's app ends that trust, the badge goes, and the vault locks the next time the
 * window closes, like any vault that is not trusted.
 */
export async function adminBlocksTrustEnds(ctx) {
  const { ui } = ctx;
  const { admin, member, team, vault, a, m } = await teamVaultWorld(ctx, ['tr13a', 'tr13b']);
  await ui.invoke(a, 'team_agent_trust_set', { teamId: team.id, allowed: true });
  ctx.checkEqual(await ui.invoke(m, 'team_trust_allowed_vaults'), [vault.id], 'the admin allowed agent trust');
  await ui.invoke(m, 'vault_trust_grant', { vaultId: vault.id });
  await ui.waitFor(async () => (await trustMark(m, vault.id)) === 'trusted', { label: 'the Trusted badge' });
  await closeToTray(m);
  ctx.checkEqual((await ui.invoke(m, 'open_vaults_list')).vaults.map((v) => v.id), [vault.id], 'the trusted team vault stays open with the window closed');
  await reopenFromTray(m);
  await ctx.flows.waitForScreen(m, 'main');
  ctx.step('trusted team vault: it stayed open with the window closed');

  await adminSwitches(ctx, a, false);
  ctx.checkEqual(await serverAllows(ctx, team), false, 'the server no longer allows agent trust');
  ctx.checkEqual(await ui.invoke(m, 'team_trust_allowed_vaults'), [], "the member's app reads that agent trust is off");
  await ui.waitFor(async () => (await ui.invoke(m, 'vault_trust_list')).length === 0, { label: 'trust ended on the member computer' });
  await ui.waitFor(async () => (await trustMark(m, vault.id)) === '', { label: 'the badge gone and no trust link' });
  await ctx.shot(m, 'trust-ended-by-admin');
  await closeToTray(m);
  ctx.checkEqual((await ui.invoke(m, 'open_vaults_list')).vaults, [], 'with trust ended, the team vault locks when the window closes');
  await reopenFromTray(m);
  await expectTrustAudit(ctx, team, [['agent_trust_allowed', admin.email], ['vault_trust_granted', member.email], ['agent_trust_blocked', admin.email]], 'the team audit log has the switch on, the grant and the switch off');
  ctx.step('the admin turned agent trust off: trust ended, the badge went, and the vault locked when the window closed');
}

/**
 * A trusted team vault stays open with the window closed. When the team admin removes the member from
 * the team, the member's app reads the team rows again, finds the team vault gone, ends its trust and
 * locks it, as it would a vault never trusted. A read before the removal keeps the trust.
 */
export async function leavingTeamEndsTrust(ctx) {
  const { ui } = ctx;
  const { admin, member, team, vault, a, m } = await teamVaultWorld(ctx, ['tr30a', 'tr30b']);
  await ui.invoke(a, 'team_agent_trust_set', { teamId: team.id, allowed: true });
  ctx.checkEqual(await ui.invoke(m, 'team_trust_allowed_vaults'), [vault.id], 'the admin allowed agent trust');
  await ui.invoke(m, 'vault_trust_grant', { vaultId: vault.id });
  await ui.waitFor(async () => (await trustMark(m, vault.id)) === 'trusted', { label: 'the Trusted badge' });
  await closeToTray(m);
  await ui.invoke(m, 'team_trust_allowed_vaults');
  ctx.checkEqual((await ui.invoke(m, 'vault_trust_list')).map((r) => r.vaultId), [vault.id], 'a read while still in the team keeps the trust');
  ctx.checkEqual((await ui.invoke(m, 'open_vaults_list')).vaults.map((v) => v.id), [vault.id], 'the trusted team vault stays open with the window closed');
  ctx.step('trusted team vault, window closed: it stays open and a fresh read keeps its trust');

  const asAdmin = await ctx.userDb(admin);
  const removed = await asAdmin.from('team_members').delete().eq('team_id', team.id).eq('user_id', member.id);
  ctx.check(!removed.error, `the admin removed the member from the team: ${JSON.stringify(removed.error)}`);
  ctx.checkEqual(await ctx.rows('team_members', { team_id: team.id, user_id: member.id }), [], 'the server no longer lists the member in the team');
  ctx.checkEqual(await ui.invoke(m, 'team_trust_allowed_vaults'), [], "the member's app reads that it no longer reaches the team vault");
  await ui.waitFor(async () => (await ui.invoke(m, 'vault_trust_list')).length === 0, { label: 'trust ended on the member computer' });
  await ui.waitFor(async () => (await ui.invoke(m, 'open_vaults_list')).vaults.length === 0, { label: 'the team vault locked with the window closed' });
  await reopenFromTray(m);
  // No vault is open now: the window shows its no-vault screen.
  await ctx.flows.waitForScreen(m, 'hub');
  await ctx.shot(m, 'trust-ended-on-leaving-team');
  ctx.step('removed from the team: trust ended and the team vault locked, since the window was closed');
}
