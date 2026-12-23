import type { KeyObject } from 'node:crypto';
import { type Caller, Ctx, type Directory } from './context.ts';
import { Engine, type QueryRequest } from './engine.ts';
import { ApiError, ConflictError, PartDone } from './errors.ts';
import { Sessions } from './rpc/sessions.ts';
import { rateLimitHit } from './rpc/rate-limit.ts';
import { submitFingerprint } from './rpc/fingerprint.ts';
import { teamMembersWithEmail, upsertVaultEntryVersioned } from './rpc/team.ts';
import { finishTeamDissolution, reconcileVaultMembership, removeTeamMember } from './rpc/team-offboarding.ts';
import { addTeamVaultMember, createTeamVault, removeTeamVaultMember, rotateTeamVaultKey } from './rpc/team-rotation.ts';
import { setTeamAgentTrust } from './rpc/team-agent-trust.ts';
import { setTeamAgentMemory } from './rpc/team-agent-memory.ts';
import { scheduledRunsAllowed } from './rpc/scheduled-plan.ts';
import { pairingAllowedRpc, relayToken } from './rpc/relay-access.ts';
import { pairingCancel, pairingConfirm, pairingRemove, pairingStart, pairingTouch } from './rpc/pairing.ts';
import { PendingPush, type Push, pairingPushRegister, pushSend } from './rpc/push.ts';
import { type FileStore, Storage, type StorageRequest } from './storage.ts';
import type { Store } from './store.ts';
import type { Effects } from './triggers.ts';
import { UnitOfWork } from './uow.ts';

export type ApiRequest =
  | ({ kind: 'query' } & QueryRequest)
  | { kind: 'rpc'; fn: string; args?: Record<string, unknown> }
  | ({ kind: 'storage' } & StorageRequest);

export interface ApiResponse {
  status: number;
  body: { data: unknown; count?: number | null; error: { code: string; message: string; details: string | null; hint: string | null } | null };
}

export interface Deps {
  store: Store;
  files: FileStore;
  directory: Directory;
  effects: Effects;
  now?: () => number;
  /** Abuse scoring on fingerprints. Off only on the local stack, where every test account shares one Mac. */
  abuseChecks?: boolean;
  /** Pushes to paired phones and their lookup credentials; absent where the server is not set up for them. */
  push?: Push;
  /** Signs relay tokens; null or absent where the server is not set up for the relay. */
  relayKey?: KeyObject | null;
}

const MAX_ATTEMPTS = 8;
/** Appwrite ends the function after 30 seconds, so a long operation answers before that. */
const NEW_PART_UNTIL_MS = 20_000;

type Rpc = (ctx: Ctx, args: Record<string, unknown>, fx: Effects, deps: Deps) => Promise<unknown>;

const sessions = (ctx: Ctx, fx: Effects) => new Sessions(ctx, new Engine(ctx.definer(), fx));

const RPCS: Record<string, Rpc> = {
  vault_session_peek: (ctx, a, fx) => sessions(ctx, fx).peek(a),
  vault_session_acquire: (ctx, a, fx) => sessions(ctx, fx).acquire(a),
  vault_session_heartbeat: (ctx, a, fx) => sessions(ctx, fx).heartbeat(a),
  vault_session_release: (ctx, a, fx) => sessions(ctx, fx).release(a),
  vault_session_abandon: (ctx, a, fx) => sessions(ctx, fx).abandon(a),
  vault_owner_release: (ctx, a, fx) => sessions(ctx, fx).ownerRelease(a),
  upsert_vault_entry_versioned: (ctx, a, fx) => upsertVaultEntryVersioned(ctx, new Engine(ctx.definer(), fx), a),
  remove_team_member: (ctx, a, fx) => removeTeamMember(ctx, new Engine(ctx, fx), a),
  reconcile_vault_membership: (ctx, a, fx) => reconcileVaultMembership(ctx, fx, a),
  finish_team_dissolution: (ctx, a, fx) => finishTeamDissolution(ctx, new Engine(ctx, fx), a),
  rotate_team_vault_key: (ctx, a, fx) => rotateTeamVaultKey(ctx, new Engine(ctx.definer(), fx), a),
  add_team_vault_member: (ctx, a, fx) => addTeamVaultMember(ctx, new Engine(ctx, fx), a),
  create_team_vault: (ctx, a, fx) => createTeamVault(ctx, new Engine(ctx, fx), a),
  remove_team_vault_member: (ctx, a, fx) => removeTeamVaultMember(ctx, fx, a),
  get_team_members_with_email: (ctx, a) => teamMembersWithEmail(ctx, a),
  set_team_agent_trust: (ctx, a, fx) => setTeamAgentTrust(ctx, new Engine(ctx.definer(), fx), a),
  set_team_agent_memory: (ctx, a, fx) => setTeamAgentMemory(ctx, new Engine(ctx.definer(), fx), a),
  scheduled_runs_allowed: (ctx) => scheduledRunsAllowed(ctx),
  relay_token: (ctx, a, _fx, deps) => relayToken(ctx, a, deps.relayKey ?? null),
  pairing_allowed: (ctx) => pairingAllowedRpc(ctx),
  pairing_start: (ctx, a, fx) => pairingStart(ctx, new Engine(ctx.definer(), fx), a),
  pairing_confirm: (ctx, a, fx) => pairingConfirm(ctx, new Engine(ctx.definer(), fx), a),
  pairing_cancel: (ctx, a, fx) => pairingCancel(ctx, new Engine(ctx.definer(), fx), a),
  pairing_remove: (ctx, a, fx) => pairingRemove(ctx, new Engine(ctx.definer(), fx), a),
  pairing_touch: (ctx, a, fx) => pairingTouch(ctx, new Engine(ctx.definer(), fx), a),
  pairing_push_register: (ctx, a, fx, deps) => pairingPushRegister(ctx, new Engine(ctx.definer(), fx), a, deps.push),
  push_send: (ctx, a, fx, deps) => pushSend(ctx, new Engine(ctx.definer(), fx), a, deps.push, deps.store),
  submit_fingerprint: (ctx, a, fx, deps) => submitFingerprint(ctx, new Engine(ctx.definer(), fx), a, deps.abuseChecks !== false),
  rate_limit_hit: (ctx, a, fx) => rateLimitHit(ctx, new Engine(ctx.definer(), fx), a),
};

async function once(req: ApiRequest, caller: Caller, deps: Deps): Promise<{ data: unknown; count: number | null }> {
  const uow = new UnitOfWork(deps.store, deps.now ? deps.now() : Date.now());
  const ctx = new Ctx(caller, uow, deps.directory);
  let result: { data: unknown; count: number | null };
  if (req.kind === 'query') {
    result = await new Engine(ctx, deps.effects).query(req);
  } else if (req.kind === 'rpc') {
    const fn = typeof req.fn === 'string' && Object.hasOwn(RPCS, req.fn) ? RPCS[req.fn] : undefined;
    if (!fn) throw new ApiError('PGRST202', `Could not find the function public.${String(req.fn)} in the schema cache`, 404);
    if (caller.role === 'anon' && req.fn !== 'vault_session_peek') throw new ApiError('28000', 'not authenticated');
    result = { data: (await fn(ctx, req.args ?? {}, deps.effects, deps)) ?? null, count: null };
  } else if (req.kind === 'storage') {
    result = { data: await new Storage(ctx, new Engine(ctx.definer(), deps.effects), deps.files).run(req), count: null };
  } else {
    throw new ApiError('PGRST100', 'unknown request kind');
  }
  await uow.commit();
  return result;
}

export async function handle(req: ApiRequest, caller: Caller, deps: Deps): Promise<ApiResponse> {
  // A rotation is bound to the client's snapshot, including the members it wrapped for.
  // After any concurrent write the client must reread that vault before trying again.
  const attempts = req.kind === 'rpc' && req.fn === 'rotate_team_vault_key' ? 1 : MAX_ATTEMPTS;
  const clock = deps.now ?? Date.now;
  const started = clock();
  for (let attempt = 1; ; attempt++) {
    let committed = false;
    try {
      const { data: result, count } = await once(req, caller, deps);
      committed = true;
      const data = result instanceof PendingPush ? await result.deliver() : result;
      return { status: 200, body: { data, count, error: null } };
    } catch (e) {
      if (e instanceof PartDone) {
        if (clock() - started < NEW_PART_UNTIL_MS) {
          attempt = 0;
          continue;
        }
        e = new ApiError('57014', 'This takes longer than one request may. Part of it is done. Send the same request again to go on.', 503, null, 'part_done');
      }
      if (!committed && e instanceof ConflictError && attempt < attempts) {
        await new Promise((r) => setTimeout(r, Math.random() * 25 * attempt));
        continue;
      }
      if (e instanceof ApiError) return { status: e.status, body: { data: null, error: e.toJSON() } };
      if (e instanceof ConflictError) {
        return { status: 409, body: { data: null, error: { code: '40001', message: 'could not serialize access due to concurrent update', details: null, hint: null } } };
      }
      console.error('[api] unexpected error:', e);
      return { status: 500, body: { data: null, error: { code: 'XX000', message: 'internal error', details: null, hint: null } } };
    }
  }
}
