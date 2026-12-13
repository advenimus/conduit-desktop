import type { Ctx } from '../context.ts';
import { tableSpec } from '../../schema/tables.ts';
import { ApiError } from '../errors.ts';
import { planAllows } from './plan-feature.ts';

export const PAIRING_FEATURE = 'pairing_enabled';
const MAX_LINKS = 200;

export interface RelayAccess {
  pairing_allowed: boolean;
  links: { id: string; host_id: string }[];
}

export function pairingAllowed(ctx: Ctx, uid: string): Promise<boolean> {
  return planAllows(ctx, uid, PAIRING_FEATURE);
}

/** Refuses (42501) a caller whose plan does not include pairing. */
export async function requirePairingPlan(ctx: Ctx, uid: string): Promise<void> {
  if (!(await pairingAllowed(ctx, uid))) throw new ApiError('42501', 'Pairing a phone is part of Pro and Team.');
}

/** The host's own check, asked before it serves a paired phone: the same rule the relay applies. */
export async function pairingAllowedRpc(ctx: Ctx): Promise<{ allowed: boolean }> {
  return { allowed: await pairingAllowed(ctx, ctx.requireUid()) };
}

/**
 * What the relay may connect for the caller: whether their plan includes pairing, and the links it
 * may route (active pairings, and pending ones whose code has not expired). Pairings outlive a lapsed
 * plan, so they work again on renewal.
 */
export async function relayAccess(ctx: Ctx): Promise<RelayAccess> {
  const uid = ctx.requireUid();
  const rows = await ctx.uow.list(tableSpec('pairings'), [
    { column: 'user_id', op: 'eq', value: uid },
    { column: 'status', op: 'in', value: ['active', 'pending'] },
  ]);
  const live = rows.filter(
    (r) => r.status === 'active' || (typeof r.expires_at === 'string' && Date.parse(r.expires_at) > ctx.uow.now),
  );
  return {
    pairing_allowed: await pairingAllowed(ctx, uid),
    links: live.slice(0, MAX_LINKS).map((r) => ({ id: r.id as string, host_id: r.host_id as string })),
  };
}
