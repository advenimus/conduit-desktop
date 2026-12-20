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
  if (profile && profile.primary_team_id === team.id) {
    const patch: Row = { primary_team_id: null, updated_at: ctx.uow.nowIso() };
    if (profile.stripe_subscription_id === null || profile.stripe_subscription_id === team.stripe_subscription_id) {
      const free = await ctx.uow.first(tableSpec('tiers'), [{ column: 'name', op: 'eq', value: 'free' }]);
      if (!free) throw new ApiError('55000', 'The Free tier must be configured before removing this member.', 503);
      Object.assign(patch, {
        tier_id: free.id, stripe_subscription_id: null, subscription_status: dissolution ? 'canceled' : null,
        subscription_period_end: null, cancel_at_period_end: false, trial_ends_at: null,
      });
    }
    await engine.updateRow(PROFILES, profile, patch);
  }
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
  const member = { team_vault_id: vaultId, user_id: userId };
  syncVaultAccess(ctx, fx, member, role);
  return { ...member, role };
}

export async function finishTeamDissolution(ctx: Ctx, engine: Engine, fx: Effects, args: Row): Promise<Row> {
  const team = await subscription(ctx, args);
  const scope = [{ column: 'team_id', op: 'eq' as const, value: team.id }];
  if (await ctx.uow.exists(MEMBERS, scope)) changed();
  for (const vault of await ctx.uow.list(tableSpec('team_vaults'), scope)) {
    const id = vault.id as string;
    await guardVault(ctx, id);
    if (await ctx.uow.exists(tableSpec('team_vault_members'), [{ column: 'team_vault_id', op: 'eq', value: id }])) changed();
    if (!fx.hasVaultMemberships || await fx.hasVaultMemberships(id)) {
      throw new ApiError('58000', 'Verify Realtime access before releasing the subscription.', 503, null, 'vault_membership_sync_failed');
    }
  }
  for (const invitation of await ctx.uow.list(INVITATIONS, [...scope, { column: 'status', op: 'eq', value: 'pending' }])) {
    await engine.updateRow(INVITATIONS, invitation, { status: 'expired', responded_at: ctx.uow.nowIso() });
  }
  await engine.updateRow(TEAMS, team, { stripe_subscription_id: null, updated_at: ctx.uow.nowIso() });
  return { team_id: team.id, stripe_subscription_id: null };
}
