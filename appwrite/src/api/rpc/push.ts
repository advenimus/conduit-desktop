import type { KeyObject } from 'node:crypto';
import { tableSpec } from '../../schema/tables.ts';
import type { Ctx } from '../context.ts';
import type { Engine } from '../engine.ts';
import { ApiError } from '../errors.ts';
import type { Store } from '../store.ts';
import { UnitOfWork } from '../uow.ts';
import type { PushSender } from '../push/apns-sender.ts';
import { signLookupCredential } from '../push/keys.ts';
import { apnsNotification, type PushEvent } from '../push/notification.ts';
import { countHit } from './rate-limit.ts';
import { guardPairings, ownActivePairing } from './pairing.ts';
import { requirePairingPlan } from './relay-access.ts';

/** How pushes leave the function; each part is null when the server is not set up for it. */
export interface Push {
  /** Signs the lookup credentials notification extensions join their link with. */
  lookupKey(): KeyObject | null;
  /** A sender for this call, closed when the call is done. */
  sender(): PushSender | null;
}

const PAIRINGS = tableSpec('pairings');
const PAIRING_PUSH = tableSpec('pairing_push');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEVICE_TOKEN_RE = /^[0-9a-f]{64,200}$/;
const KINDS = ['needs', 'replied', 'done'] as const;
const LOOKUP_LIFETIME_SECONDS = 30 * 24 * 60 * 60;
/** The largest app icon count a host may send; a host never has this many questions waiting. */
export const MAX_BADGE = 999;
/** Pushes one account's hosts may send a minute: far above an agent's pace, well below a runaway loop. */
const PUSHES_PER_MINUTE = 60;

type Json = Record<string, unknown>;

function deviceToken(raw: unknown): string | null {
  if (raw === null) return null;
  const token = typeof raw === 'string' ? raw.toLowerCase() : '';
  if (!DEVICE_TOKEN_RE.test(token) || token.length % 2 !== 0) throw new ApiError('22023', 'p_device_token must be an APNs device token in hex');
  return token;
}

function kindsOf(raw: unknown): string {
  if (!Array.isArray(raw) || !raw.every((k) => (KINDS as readonly unknown[]).includes(k))) {
    throw new ApiError('22023', `p_kinds must list some of ${KINDS.join(', ')}`);
  }
  return KINDS.filter((k) => raw.includes(k)).join(',');
}

/** A device token belongs to one account: registering it drops every other account's rows for it. */
async function releaseTokenFromOthers(ctx: Ctx, engine: Engine, token: string, uid: string): Promise<void> {
  const rows = await ctx.uow.list(PAIRING_PUSH, [{ column: 'device_token', op: 'eq', value: token }]);
  for (const row of rows) if (row.user_id !== uid) await engine.deleteRow(PAIRING_PUSH, row);
}

/**
 * A paired phone says where it takes pushes for one pairing (its APNs device token, null to stop)
 * and which of the three kinds it wants. It gets back the lookup credential its notification
 * extensions join that link with, so they never hold the account's session. A device token
 * belongs to one account: registering it ends every other account's pushes to it.
 */
export async function pairingPushRegister(ctx: Ctx, engine: Engine, args: Json, push: Push | undefined): Promise<Json> {
  const uid = ctx.requireUid();
  await guardPairings(ctx.uow, uid);
  const pairing = await ownActivePairing(ctx, args, uid);
  const token = deviceToken(args.p_device_token);
  const kinds = kindsOf(args.p_kinds);
  const kept = await ctx.uow.get(PAIRING_PUSH, pairing.id as string);
  if (token !== null) await releaseTokenFromOthers(ctx, engine, token, uid);
  if (token === null) {
    if (kept) await engine.deleteRow(PAIRING_PUSH, kept);
  } else if (kept) {
    await engine.updateRow(PAIRING_PUSH, kept, { device_token: token, kinds, updated_at: ctx.uow.nowIso() });
  } else {
    await engine.insertRow(PAIRING_PUSH, { pairing_id: pairing.id, user_id: uid, host_id: pairing.host_id, device_token: token, kinds });
  }
  const key = push?.lookupKey() ?? null;
  if (key === null) return { lookup: null };
  const expiresAt = (Math.floor(ctx.uow.now / 1000) + LOOKUP_LIFETIME_SECONDS) * 1000;
  const credential = signLookupCredential({ userId: uid, hostId: pairing.host_id as string, linkId: pairing.id as string, expiresAt }, key);
  return { lookup: { credential, expires_at: new Date(expiresAt).toISOString() } };
}

function uuidArg(args: Json, name: string): string {
  const v = args[name];
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new ApiError('22023', `${name} must be a UUID`);
  return v;
}

/** Optional: older hosts send no count, and their pushes leave the app icon as it is. */
function badgeArg(args: Json): { badge?: number } {
  const v = args.p_badge;
  if (v === undefined) return {};
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_BADGE) {
    throw new ApiError('22023', `p_badge must be a whole number from 0 to ${MAX_BADGE}`);
  }
  return { badge: v };
}

function eventOf(args: Json): PushEvent {
  const hostId = uuidArg(args, 'p_host_id');
  const kind = args.p_kind;
  if (kind === 'needs' || kind === 'answered') {
    if (args.p_chat_id !== undefined) throw new ApiError('22023', 'a question push names its request only');
    return { kind, hostId, requestId: uuidArg(args, 'p_request_id'), ...badgeArg(args) };
  }
  if (kind === 'replied' || kind === 'done') {
    if (args.p_request_id !== undefined) throw new ApiError('22023', 'a chat push names its chat only');
    return { kind, hostId, chatId: uuidArg(args, 'p_chat_id'), ...badgeArg(args) };
  }
  throw new ApiError('22023', 'p_kind must be needs, answered, replied or done');
}

/** An answered question goes to the phones that were told it waited. */
const wants = (kinds: unknown, event: PushEvent) => String(kinds).split(',').includes(event.kind === 'answered' ? 'needs' : event.kind);

/** A push has to wait for the rate-limit write to commit, and the caller needs the APNs result. */
export class PendingPush {
  readonly deliver: () => Promise<{ devices: number }>;
  constructor(deliver: PendingPush['deliver']) {
    this.deliver = deliver;
  }
}

/**
 * A host tells the caller's phones paired to it that an agent needs them, replied or is done, or that
 * a question was answered. The text is always one of the three fixed ones; only ids travel. Sent once
 * the call commits, so a retried call never sends twice. A device token APNs no longer takes is
 * dropped.
 */
export async function pushSend(ctx: Ctx, engine: Engine, args: Json, push: Push | undefined, store: Store): Promise<PendingPush> {
  const uid = ctx.requireUid();
  const event = eventOf(args);
  const ids = args.p_pairing_ids;
  if (ids !== undefined && (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string' && UUID_RE.test(id)))) {
    throw new ApiError('22023', 'p_pairing_ids must be a list of UUIDs');
  }
  const only = ids === undefined ? null : new Set<string>(ids);
  await requirePairingPlan(ctx, uid);
  const hit = await countHit(ctx, engine, `push:${uid}`, PUSHES_PER_MINUTE, 60);
  if (!hit.allowed) throw new ApiError('54000', 'too many pushes; try again in a minute');
  const rows = await ctx.uow.list(PAIRING_PUSH, [
    { column: 'user_id', op: 'eq', value: uid },
    { column: 'host_id', op: 'eq', value: event.hostId },
  ]);
  const targets: Json[] = [];
  for (const row of rows) {
    if (only && !only.has(row.pairing_id as string)) continue;
    if (!wants(row.kinds, event)) continue;
    const pairing = await ctx.uow.get(PAIRINGS, row.pairing_id as string);
    if (pairing?.status === 'active' && pairing.user_id === uid) targets.push(row);
  }
  return new PendingPush(async () => {
    if (targets.length === 0) return { devices: 0 };
    const sender = push?.sender() ?? null;
    if (!sender) throw new ApiError('55000', 'push notifications are not configured', 503);
    const gone: Json[] = [];
    const failed: string[] = [];
    try {
      const notification = apnsNotification(event, Math.floor(ctx.uow.now / 1000));
      for (const row of targets) {
        const result = await sender.send(row.device_token as string, notification);
        if (result === 'gone') gone.push(row);
        if (result === 'failed') failed.push(row.pairing_id as string);
      }
    } finally {
      sender.close();
    }
    if (gone.length > 0) {
      // A cleanup conflict must never replay a notification APNs already accepted.
      await dropTokens(store, uid, gone, ctx.uow.now).catch(() => console.warn('[push] could not remove retired device tokens'));
    }
    if (failed.length > 0) throw new ApiError('55000', 'APNs did not accept every push', 503, JSON.stringify(failed));
    return { devices: targets.length - gone.length };
  });
}

async function dropTokens(store: Store, uid: string, rows: readonly Json[], now: number): Promise<void> {
  const uow = new UnitOfWork(store, now);
  await guardPairings(uow, uid);
  for (const row of rows) {
    const current = await uow.get(PAIRING_PUSH, row.pairing_id as string);
    if (current && current.device_token === row.device_token) uow.stage('delete', PAIRING_PUSH, current);
  }
  await uow.commit();
}
