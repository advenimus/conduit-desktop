import type { KeyObject } from 'node:crypto';
import type { Ctx } from '../context.ts';
import { ApiError } from '../errors.ts';
import { signRelayToken } from '../relay-token.ts';
import { tableSpec } from '../../schema/tables.ts';

export const PAIRING_FEATURE = 'pairing_enabled';
/** How long a relay token is good for; clients send a fresh one before it runs out. */
export const RELAY_TOKEN_SECONDS = 5 * 60;
const PAIRINGS = tableSpec('pairings');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function pairingAllowed(ctx: Ctx, uid: string): Promise<boolean> {
  const profile = await ctx.profile(uid);
  if (profile === null) return false;
  if (profile.is_team_member === true) return true;
  const features = (await ctx.tierOf(uid))?.features as Record<string, unknown> | undefined;
  return features?.[PAIRING_FEATURE] === true;
}

/** The host's own check, asked before it serves a paired phone: the same rule the relay applies. */
export async function pairingAllowedRpc(ctx: Ctx): Promise<{ allowed: boolean }> {
  return { allowed: await pairingAllowed(ctx, ctx.requireUid()) };
}

/**
 * A relay token for one of the caller's pairings (`docs/RELAY.md`): whether their plan includes
 * pairing, and the link with its host while it is live (active, or pending with its code not yet
 * expired). The relay is shown only this, never the account's session. Pairings outlive a lapsed
 * plan, so they work again on renewal. A pairing id that was never the caller's gets no token, so a
 * token can only ever speak for the caller's own links.
 */
export async function relayToken(ctx: Ctx, args: Record<string, unknown>, key: KeyObject | null): Promise<{ token: string; expires_at: string }> {
  const uid = ctx.requireUid();
  const id = args.p_id;
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new ApiError('22023', 'p_id must be a UUID');
  const row = await ctx.uow.get(PAIRINGS, id);
  if (row === null || row.user_id !== uid) throw new ApiError('P0002', 'no such pairing');
  if (key === null) throw new ApiError('55000', 'the relay is not set up on this server', 503);
  const live = row.status === 'active' || (row.status === 'pending' && typeof row.expires_at === 'string' && Date.parse(row.expires_at) > ctx.uow.now);
  const issuedAt = Math.floor(ctx.uow.now / 1000);
  const expiresAt = issuedAt + RELAY_TOKEN_SECONDS;
  const token = signRelayToken(
    { userId: uid, linkId: id, issuedAt, expiresAt, pairingAllowed: await pairingAllowed(ctx, uid), links: live ? [{ id, host_id: row.host_id as string }] : [] },
    key,
  );
  return { token, expires_at: new Date(expiresAt * 1000).toISOString() };
}
