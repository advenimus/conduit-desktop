import { tableSpec } from '../../schema/tables.ts';
import { coerce } from '../codec.ts';
import type { Ctx } from '../context.ts';
import type { Engine } from '../engine.ts';
import { ApiError } from '../errors.ts';
import type { Row } from '../filters.ts';
import { syncVaultAccess, type Effects } from '../triggers.ts';
import { guardVault } from '../vault-version.ts';

const TEAMS = tableSpec('teams');
const MEMBERS = tableSpec('team_members');
const PROFILES = tableSpec('user_profiles');
const INVITATIONS = tableSpec('team_invitations');

function changed(): never {
  throw new ApiError('40001', 'The team or subscription changed. Reload the team and retry.', 409);
}

function requireService(ctx: Ctx): void {
  if (!ctx.isService) throw new ApiError('42501', 'Service access required.');
}

async function subscription(ctx: Ctx, args: Row): Promise<Row> {
  requireService(ctx);
  const id = coerce(TEAMS, 'id', args.p_team_id);
  const expected = args.p_subscription_id;
  if (typeof id !== 'string' || typeof expected !== 'string' || !expected.trim()) changed();
  await ctx.uow.guard(`team:${id}`);
  ctx.uow.requireSingleTransaction();
  const team = await ctx.uow.get(TEAMS, id);
  if (!team || team.stripe_subscription_id !== expected) changed();
  return team;
}

/** An owner keeps vaults of a team that ended, and the desktop finds them by the team the profile names. The one it names already, else their newest. */
async function teamOfTheirOwn(ctx: Ctx, profile: Row): Promise<unknown> {
  const own = await ctx.uow.list(TEAMS, [{ column: 'owner_id', op: 'eq', value: profile.id }], { order: [{ column: 'created_at', ascending: false }] });
  return (own.find((t) => t.id === profile.primary_team_id) ?? own[0])?.id ?? null;
}

/** Memberships and the subscription decide the plan; primary_team_id only names the team shown first. */
async function planAfterLeaving(ctx: Ctx, profile: Row, team: Row, dissolution: boolean): Promise<Row> {
  const onAnotherTeam = profile.is_team_member === true;
  const patch: Row = { updated_at: ctx.uow.nowIso() };
  if (onAnotherTeam) {
    const seat = await ctx.uow.first(MEMBERS, [{ column: 'user_id', op: 'eq', value: profile.id }]);
    if (profile.primary_team_id === team.id) patch.primary_team_id = seat?.team_id ?? null;
  } else if (team.owner_id !== profile.id) {
    patch.primary_team_id = await teamOfTheirOwn(ctx, profile);
  }
  const ownPlan = profile.stripe_subscription_id !== null && profile.stripe_subscription_id !== team.stripe_subscription_id;
  if (ownPlan) return patch;
  const billing = { stripe_subscription_id: null, subscription_period_end: null, cancel_at_period_end: false, trial_ends_at: null };
  if (onAnotherTeam) return { ...patch, ...billing, subscription_status: null };
  const free = await ctx.uow.first(tableSpec('tiers'), [{ column: 'name', op: 'eq', value: 'free' }]);
  if (!free) throw new ApiError('55000', 'The Free tier must be configured before removing this member.', 503);
  return { ...patch, ...billing, tier_id: free.id, subscription_status: dissolution ? 'canceled' : null };
}

/** Only the website service may identify a verified admin or explicitly select Stripe dissolution. */
export async function removeTeamMember(ctx: Ctx, engine: Engine, args: Row): Promise<Row> {
  const team = await subscription(ctx, args);
  const id = coerce(MEMBERS, 'id', args.p_member_id);
  const userId = coerce(MEMBERS, 'user_id', args.p_user_id);
  if (typeof id !== 'string' || typeof userId !== 'string') changed();
  const dissolution = args.p_admin_id === null;
  if (!dissolution) {
    const actor = coerce(MEMBERS, 'user_id', args.p_admin_id);
    if (!actor || actor === userId || team.owner_id === userId || !(await ctx.isTeamAdmin(team.id, actor))) {
      throw new ApiError('42501', 'Removing this member requires a different team admin.');
    }
  }
  const member = await ctx.uow.get(MEMBERS, id);
  if (!member || member.team_id !== team.id || member.user_id !== userId) changed();
  await ctx.uow.guard(`profile:${userId}`);
  await engine.deleteRow(MEMBERS, member);
  const profile = await ctx.profile(userId);
  if (profile) await engine.updateRow(PROFILES, profile, await planAfterLeaving(ctx, profile, team, dissolution));
  return { team_id: team.id, user_id: userId, id };
}

/** Recompute grants from current records. A missing user, team membership, or vault means revoke. */
export async function reconcileVaultMembership(ctx: Ctx, fx: Effects, args: Row): Promise<Row> {
  requireService(ctx);
  const spec = tableSpec('team_vault_members');
  const vaultId = coerce(spec, 'team_vault_id', args.p_vault_id);
  const userId = coerce(spec, 'user_id', args.p_user_id);
  if (typeof vaultId !== 'string' || typeof userId !== 'string') changed();
  await guardVault(ctx, vaultId);
  const vault = await ctx.teamVault(vaultId);
  if (vault) await ctx.uow.guard(`team:${vault.team_id}`);
  const role = await ctx.vaultRole(vaultId, userId);
  syncVaultAccess(ctx, fx, vaultId);
  return { team_vault_id: vaultId, user_id: userId, role };
}

export async function finishTeamDissolution(ctx: Ctx, engine: Engine, args: Row): Promise<Row> {
  const team = await subscription(ctx, args);
  const scope = [{ column: 'team_id', op: 'eq' as const, value: team.id }];
  if (await ctx.uow.exists(MEMBERS, scope)) changed();
  for (const vault of await ctx.uow.list(tableSpec('team_vaults'), scope)) {
    const others = [{ column: 'team_vault_id', op: 'eq' as const, value: vault.id }, { column: 'user_id', op: 'neq' as const, value: team.owner_id }];
    if (await ctx.uow.exists(tableSpec('team_vault_members'), others)) changed();
  }
  for (const invitation of await ctx.uow.list(INVITATIONS, [...scope, { column: 'status', op: 'eq', value: 'pending' }])) {
    await engine.updateRow(INVITATIONS, invitation, { status: 'expired', responded_at: ctx.uow.nowIso() });
  }
  await engine.updateRow(TEAMS, team, { stripe_subscription_id: null, updated_at: ctx.uow.nowIso() });
  return { team_id: team.id, stripe_subscription_id: null };
}
