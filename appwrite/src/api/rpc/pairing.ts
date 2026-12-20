import { tableSpec } from '../../schema/tables.ts';
import type { Ctx } from '../context.ts';
import type { Engine } from '../engine.ts';
import { ApiError } from '../errors.ts';
import { requirePairingPlan } from './relay-access.ts';

const PAIRINGS = tableSpec('pairings');
const PAIRING_PUSH = tableSpec('pairing_push');
/** How long a host's QR code stays good. */
export const PAIRING_LIFETIME_SECONDS = 5 * 60;
const NAME_MAX = 100;
/** Codes showing at once across all of a user's hosts; it keeps the relay's list of a user's links short. */
const MAX_PENDING = 5;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

type Json = Record<string, unknown>;

/** Take before reading a pairing to change its status or register its phone for pushes.
 * A concurrent change forces the call to retry against the newer status. */
export function guardPairings(uow: Ctx['uow'], uid: string): Promise<void> {
  return uow.guard(`pairings:${uid}`);
}

function plainName(raw: unknown, what: string, required: boolean): string | null {
  if (raw === null || raw === undefined) {
    if (required) throw new ApiError('22023', `${what} is required`);
    return null;
  }
  if (typeof raw !== 'string') throw new ApiError('22023', `${what} must be text`);
  const name = raw.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  if (name.length === 0 && required) throw new ApiError('22023', `${what} is required`);
  return name.length > 0 ? name : null;
}

/** The caller's own pending pairing `id`, or P0002. */
async function ownPending(ctx: Ctx, args: Json, uid: string) {
  const id = typeof args.p_id === 'string' ? args.p_id : null;
  const row = id === null ? null : await ctx.uow.get(PAIRINGS, id);
  if (row === null || row.user_id !== uid || row.status !== 'pending') throw new ApiError('P0002', 'no pairing waiting for confirmation');
  return row;
}

/**
 * A host starts showing a QR code. The pairing belongs to the caller and lapses a few minutes from
 * the server's clock; any earlier code still showing on the same host ends. Rows are written only
 * here and in the two calls below: the table takes no direct writes. engine runs as definer.
 */
export async function pairingStart(ctx: Ctx, engine: Engine, args: Json): Promise<Json> {
  const uid = ctx.requireUid();
  const hostId = typeof args.p_host_id === 'string' ? args.p_host_id.toLowerCase() : '';
  if (!UUID_RE.test(hostId)) throw new ApiError('22023', 'p_host_id must be a UUID');
  const hostName = plainName(args.p_host_name, 'p_host_name', true);
  await requirePairingPlan(ctx, uid);
  await guardPairings(ctx.uow, uid);
  const earlier = await ctx.uow.list(PAIRINGS, [
    { column: 'user_id', op: 'eq', value: uid },
    { column: 'host_id', op: 'eq', value: hostId },
    { column: 'status', op: 'eq', value: 'pending' },
  ]);
  for (const row of earlier) await engine.updateRow(PAIRINGS, row, { status: 'removed', updated_at: ctx.uow.nowIso() });
  const showing = (await ctx.uow.list(PAIRINGS, [
    { column: 'user_id', op: 'eq', value: uid },
    { column: 'status', op: 'eq', value: 'pending' },
  ])).filter((r) => r.host_id !== hostId && typeof r.expires_at === 'string' && Date.parse(r.expires_at) > ctx.uow.now);
  if (showing.length >= MAX_PENDING) throw new ApiError('54000', 'too many pairing codes are showing; wait a few minutes');
  const row = await engine.insertRow(PAIRINGS, {
    user_id: uid,
    host_id: hostId,
    host_name: hostName,
    remote_name: null,
    status: 'pending',
    expires_at: ctx.uow.nowIso(PAIRING_LIFETIME_SECONDS),
  });
  return { id: row.id, host_id: hostId, expires_at: row.expires_at, server_now: ctx.uow.nowIso() };
}

/** Both sides showed the same code and the user confirmed on both: the pairing becomes active, unless its code lapsed. */
export async function pairingConfirm(ctx: Ctx, engine: Engine, args: Json): Promise<Json> {
  const uid = ctx.requireUid();
  const remoteName = plainName(args.p_remote_name, 'p_remote_name', false);
  await guardPairings(ctx.uow, uid);
  const row = await ownPending(ctx, args, uid);
  if (typeof row.expires_at !== 'string' || Date.parse(row.expires_at) <= ctx.uow.now) {
    throw new ApiError('P0001', 'the pairing code has expired');
  }
  await engine.updateRow(PAIRINGS, row, { status: 'active', remote_name: remoteName, updated_at: ctx.uow.nowIso() });
  return { id: row.id, status: 'active' };
}

/** The caller's own pairing `id` in any state, or P0002. */
async function ownPairing(ctx: Ctx, args: Json, uid: string) {
  const id = typeof args.p_id === 'string' ? args.p_id : null;
  const row = id === null ? null : await ctx.uow.get(PAIRINGS, id);
  if (row === null || row.user_id !== uid) throw new ApiError('P0002', 'no such pairing');
  return row;
}

/** The caller's own active pairing `id`, or P0002. */
export async function ownActivePairing(ctx: Ctx, args: Json, uid: string) {
  const row = await ownPairing(ctx, args, uid);
  if (row.status !== 'active') throw new ApiError('P0002', 'no such pairing');
  return row;
}

/**
 * The user removes a phone, from its host or any signed-in device of the account. The relay stops
 * routing it on its next look at the account's links. The row stays as the record of the removal:
 * when, and the name of the device it came from. Works on any plan, so a lapsed plan can still
 * remove. Removing again changes nothing. Where the phone took its pushes is forgotten with it.
 */
export async function pairingRemove(ctx: Ctx, engine: Engine, args: Json): Promise<Json> {
  const uid = ctx.requireUid();
  const from = plainName(args.p_device_name, 'p_device_name', false);
  await guardPairings(ctx.uow, uid);
  const row = await ownPairing(ctx, args, uid);
  if (row.status !== 'removed') {
    const at = ctx.uow.nowIso();
    await engine.updateRow(PAIRINGS, row, { status: 'removed', removed_at: at, removed_from: from, updated_at: at });
  }
  const push = await ctx.uow.get(PAIRING_PUSH, row.id as string);
  if (push) await engine.deleteRow(PAIRING_PUSH, push);
  return { id: row.id, status: 'removed' };
}

/** How often a pairing's last use is written: at most once an hour, never per message. */
export const LAST_USED_EVERY_MS = 60 * 60_000;

/** The host served the paired phone: its last use is noted, at most once an hour. */
export async function pairingTouch(ctx: Ctx, engine: Engine, args: Json): Promise<Json> {
  const uid = ctx.requireUid();
  const row = await ownActivePairing(ctx, args, uid);
  const last = typeof row.last_used_at === 'string' ? Date.parse(row.last_used_at) : Number.NaN;
  if (!(ctx.uow.now - last < LAST_USED_EVERY_MS)) {
    const at = ctx.uow.nowIso();
    await engine.updateRow(PAIRINGS, row, { last_used_at: at });
    return { id: row.id, last_used_at: at };
  }
  return { id: row.id, last_used_at: row.last_used_at };
}

/** The codes differed or the user stopped: the pending pairing ends. */
export async function pairingCancel(ctx: Ctx, engine: Engine, args: Json): Promise<Json> {
  const uid = ctx.requireUid();
  await guardPairings(ctx.uow, uid);
  const row = await ownPending(ctx, args, uid);
  await engine.updateRow(PAIRINGS, row, { status: 'removed', updated_at: ctx.uow.nowIso() });
  return { id: row.id, status: 'removed' };
}
