/**
 * Scheduled chats on the socket: an agent lists them, and creates, changes, pauses, resumes or deletes
 * one. Every change is always-ask (request-classes.ts), so it reaches here only once the user allowed
 * it. A request is checked in full before the user is asked (previewScheduledRequest) and again when
 * it runs, against the vaults open then and the asking chat's reach, since the user may have taken a
 * while to answer.
 */

import type { Scheduler, ScheduledChatView } from '../../services/scheduled/scheduler.js';
import { scheduledInput, type ScheduledChatSetup } from '../../services/scheduled/scheduled-chat.js';
import { effortsFor, type ChatEffort } from '../../services/chats/chat-effort.js';
import { reachesVault, type VaultReach } from '../../services/chats/vault-reach.js';
import { maskSecrets } from '../../services/secrets/inline-secrets.js';
import type { ScheduleAction, ScheduleField, ScheduleInQuestion, ToolCallDetail } from '../../services/approval-queue.js';
import { fullAutoAllowed } from '../../ipc/settings.js';
import { errorResponse, successResponse, type IpcResponse } from '../ipc-response.js';
import { summaryCut } from '../request-detail.js';
import { scheduleVaults, type ScheduleVaultOption } from '../schedule-vaults.js';
import { vaultNameOf, type RequestVaultState } from '../request-vault.js';

export const SCHEDULED_REQUEST_TYPES = new Set(['ScheduledChatList', 'ScheduledChatCreate', 'ScheduledChatUpdate', 'ScheduledChatDelete']);

export interface ScheduledRequestDeps {
  /** null until the app's scheduler has started. */
  readonly scheduler: Pick<Scheduler, 'list' | 'create' | 'update' | 'setPaused' | 'remove'> | null;
  /** Every open vault, by id and name. */
  openVaults(): readonly ScheduleVaultOption[];
  /** The asking chat's vault reach; null outside any chat. */
  readonly reach: VaultReach | null;
  now(): number;
  /** Whether the user allowed Full auto in Settings. */
  fullAutoAllowed(): boolean;
}

/** The app's scheduled chats and open vaults, as a request from a chat with `reach` sees them. */
export function scheduledDeps(
  state: { readonly scheduledChats?: ScheduledRequestDeps['scheduler']; readonly openVaults: RequestVaultState['openVaults'] },
  reach: VaultReach | null,
): ScheduledRequestDeps {
  return {
    scheduler: state.scheduledChats ?? null,
    openVaults: () => state.openVaults.list().map((o) => ({ id: o.id, name: vaultNameOf(o) })),
    reach,
    now: () => Date.now(),
    fullAutoAllowed: () => fullAutoAllowed(),
  };
}

/** The scheduled chat a question about the request shows; null for any other request, or one that would be refused. */
export function scheduleInQuestion(request: { type: string; payload?: Payload }, deps: ScheduledRequestDeps): ScheduleInQuestion | null {
  const preview = previewScheduledRequest(request, deps);
  return 'ok' in preview ? preview.ok : null;
}

type Payload = Record<string, unknown>;
type Schedules = NonNullable<ScheduledRequestDeps['scheduler']>;
type Outcome<T> = { readonly ok: T } | { readonly refused: IpcResponse };

const INVALID = 'INVALID_ARGUMENT';
const SETUP_FIELDS = ['name', 'instructions', 'provider', 'model', 'effort', 'approval_mode', 'vaults', 'timing'] as const;
const QUESTION_FIELDS: readonly ScheduleField[] = ['name', 'instructions', 'provider', 'model', 'effort', 'approval_mode', 'vaults', 'timing', 'paused'];
/** Longer than any id Conduit gives a scheduled chat. */
const ID_LIMIT = 100;
const NAME_VAULTS = 'Say which vaults its runs can use in vaults: "all", or open vaults\' ids or names.';

/** A scheduled chat as an agent reads it. */
export function agentView(chat: ScheduledChatView) {
  return {
    id: chat.id,
    name: maskSecrets(chat.name),
    instructions: maskSecrets(chat.instructions),
    provider: chat.provider,
    model: chat.model,
    effort: chat.effort,
    approval_mode: chat.approvalMode,
    vaults: chat.reach.kind === 'all' ? 'all' : chat.reach.vaults.map(({ id, name }) => ({ id, name })),
    timing: chat.timing,
    paused: chat.paused,
    next_run_at: chat.nextRunAt === null ? null : new Date(chat.nextRunAt).toISOString(),
    waiting: chat.waiting,
  };
}

/** The reach as the window would send it: "all" or vault ids. */
function reachOf(payload: Payload, current: ScheduledChatView | null, deps: ScheduledRequestDeps): Outcome<unknown> {
  const vaults = scheduleVaults(payload.vaults, deps.openVaults(), deps.reach);
  if (vaults.kind === 'refused') return { refused: errorResponse(vaults.code, vaults.message) };
  if (vaults.kind === 'all') return { ok: 'all' };
  if (vaults.kind === 'chosen') return { ok: vaults.ids };
  if (current === null) return { refused: errorResponse(INVALID, NAME_VAULTS) };
  return { ok: current.reach.kind === 'all' ? 'all' : current.reach.vaults.map((v) => v.id) };
}

/** The effort a change that names none keeps: the current one while the provider and model still take it, else the default. */
function keptEffort(current: ScheduledChatView | null, provider: unknown, model: unknown): ChatEffort | null {
  const effort = current?.effort ?? null;
  if (effort === null || (provider !== 'claude' && provider !== 'codex') || (model !== null && typeof model !== 'string')) return null;
  return effortsFor(provider, model, []).includes(effort) ? effort : null;
}

/**
 * A scheduled chat's setup from the fields the agent gave over `current` (null for a new one). Vaults
 * it names must be open and in the asking chat's reach; a vault it already reaches keeps its place.
 */
function setupOf(payload: Payload, current: ScheduledChatView | null, deps: ScheduledRequestDeps): Outcome<ScheduledChatSetup> {
  const reach = reachOf(payload, current, deps);
  if ('refused' in reach) return reach;
  const pick = (field: string, kept: unknown) => (payload[field] === undefined ? kept : payload[field]);
  const provider = pick('provider', current?.provider);
  const model = pick('model', current?.model ?? null);
  const raw = {
    name: pick('name', current?.name),
    instructions: pick('instructions', current?.instructions),
    provider,
    model,
    effort: payload.effort === undefined ? keptEffort(current, provider, model) : payload.effort,
    approvalMode: pick('approval_mode', current?.approvalMode),
    reach: reach.ok,
    memoryOff: current?.memoryOff ?? false,
    timing: pick('timing', current?.timing),
  };
  const open = deps.openVaults();
  const kept = current?.reach.kind === 'chosen' ? current.reach.vaults : [];
  const nameOf = (id: string) => open.find((v) => v.id === id)?.name ?? kept.find((v) => v.id === id)?.name ?? null;
  try {
    const setup = scheduledInput(raw, nameOf, deps.now(), deps.fullAutoAllowed() || current?.approvalMode === 'full_auto');
    // An hours schedule keeps counting from when it was set unless the agent gives a new timing.
    return { ok: current !== null && payload.timing === undefined ? { ...setup, timing: current.timing } : setup };
  } catch (err) {
    return { refused: errorResponse(INVALID, (err as Error).message) };
  }
}

/** A limited chat can only read or change jobs confined to its own vaults. */
function visible(scheduler: Schedules, reach: VaultReach | null): ScheduledChatView[] {
  const chats = scheduler.list();
  if (reach?.kind !== 'chosen') return chats;
  return chats.filter((c) => c.reach.kind === 'chosen' && c.reach.vaults.every((v) => reachesVault(reach, v.id)));
}

function chosen(payload: Payload, scheduler: Schedules, reach: VaultReach | null): Outcome<ScheduledChatView> {
  const id = payload.scheduled_chat_id;
  if (typeof id !== 'string' || id === '' || id.length > ID_LIMIT) {
    return { refused: errorResponse(INVALID, 'Name the scheduled chat by its id, as scheduled_chat_list shows it.') };
  }
  const chat = visible(scheduler, reach).find((c) => c.id === id);
  return chat ? { ok: chat } : { refused: errorResponse('NOT_FOUND', `No scheduled chat has the id "${id}". scheduled_chat_list shows them.`) };
}

/** What a request would do, worked out before anything changes. */
type Plan =
  | { readonly kind: 'list'; readonly reach: VaultReach | null }
  | { readonly kind: 'create'; readonly setup: ScheduledChatSetup }
  | { readonly kind: 'update'; readonly current: ScheduledChatView; readonly setup: ScheduledChatSetup | null; readonly paused: boolean | undefined }
  | { readonly kind: 'delete'; readonly current: ScheduledChatView };

function updatePlan(payload: Payload, scheduler: Schedules, deps: ScheduledRequestDeps): Outcome<Plan> {
  const current = chosen(payload, scheduler, deps.reach);
  if ('refused' in current) return current;
  const changesSetup = SETUP_FIELDS.some((f) => payload[f] !== undefined);
  const { paused } = payload;
  if (paused !== undefined && typeof paused !== 'boolean') return { refused: errorResponse(INVALID, 'paused must be true or false.') };
  if (!changesSetup && paused === undefined) return { refused: errorResponse(INVALID, 'Say what to change.') };
  if (!changesSetup) return { ok: { kind: 'update', current: current.ok, setup: null, paused } };
  const setup = setupOf(payload, current.ok, deps);
  return 'refused' in setup ? setup : { ok: { kind: 'update', current: current.ok, setup: setup.ok, paused } };
}

function planOf(request: { type: string; payload?: Payload }, deps: ScheduledRequestDeps): Outcome<Plan> {
  const { scheduler } = deps;
  if (scheduler === null) return { refused: errorResponse('NOT_READY', 'Scheduled chats are not ready yet. Try again in a moment.') };
  const payload = request.payload ?? {};
  switch (request.type) {
    case 'ScheduledChatList': return { ok: { kind: 'list', reach: deps.reach } };
    case 'ScheduledChatCreate': {
      const setup = setupOf(payload, null, deps);
      return 'refused' in setup ? setup : { ok: { kind: 'create', setup: setup.ok } };
    }
    case 'ScheduledChatUpdate': return updatePlan(payload, scheduler, deps);
    case 'ScheduledChatDelete': {
      const current = chosen(payload, scheduler, deps.reach);
      return 'refused' in current ? current : { ok: { kind: 'delete', current: current.ok } };
    }
    default: return { refused: errorResponse('UNKNOWN_REQUEST', `Unknown request type: ${request.type}`) };
  }
}

type ScheduleShown = Omit<ScheduleInQuestion, 'action' | 'changes'>;

function shown(setup: ScheduledChatSetup, paused: boolean, currentName: string | null): ScheduleShown {
  return {
    current_name: currentName,
    name: setup.name,
    instructions: setup.instructions,
    provider: setup.provider,
    model: setup.model,
    effort: setup.effort,
    approval_mode: setup.approvalMode,
    vaults: setup.reach,
    timing: setup.timing,
    paused,
  };
}

function changesOf(before: ScheduleShown, after: ScheduleShown): ScheduleField[] {
  return QUESTION_FIELDS.filter((f) => JSON.stringify(before[f]) !== JSON.stringify(after[f]));
}

/** A change of nothing but paused is a pause or a resume; anything else is a change. */
function updateAction(changes: readonly ScheduleField[], paused: boolean | undefined): ScheduleAction {
  if (changes.join() !== 'paused') return 'change';
  return paused ? 'pause' : 'resume';
}

/**
 * What a question about the request shows: the scheduled chat as it would be after it (null for a
 * list or any other request), or why it would be refused, so the user is never asked about a call that cannot run.
 */
export function previewScheduledRequest(request: { type: string; payload?: Payload }, deps: ScheduledRequestDeps): Outcome<ScheduleInQuestion | null> {
  if (!SCHEDULED_REQUEST_TYPES.has(request.type)) return { ok: null };
  const plan = planOf(request, deps);
  if ('refused' in plan) return plan;
  const p = plan.ok;
  if (p.kind === 'list') return { ok: null };
  if (p.kind === 'create') return { ok: { ...shown(p.setup, false, null), action: 'create', changes: [] } };
  if (p.kind === 'delete') return { ok: { ...shown(p.current, p.current.paused, p.current.name), action: 'delete', changes: [] } };
  const before = shown(p.current, p.current.paused, p.current.name);
  const after = shown(p.setup ?? p.current, p.paused ?? p.current.paused, p.current.name);
  const changes = changesOf(before, after);
  return { ok: { ...after, action: updateAction(changes, p.paused), changes } };
}

/** The question's detail for a scheduled chat call: the scheduled chat it acts on by name, and the schedule. */
export function withSchedule(detail: ToolCallDetail, schedule: ScheduleInQuestion | null): ToolCallDetail {
  if (schedule === null) return detail;
  return { ...detail, target: schedule.current_name, summary: schedule.name, summary_cut: summaryCut(schedule.name), schedule };
}

async function run(plan: Plan, scheduler: Schedules): Promise<IpcResponse> {
  switch (plan.kind) {
    case 'list': return successResponse({ scheduled_chats: visible(scheduler, plan.reach).map(agentView) });
    case 'create': return successResponse({ scheduled_chat: agentView(await scheduler.create(plan.setup)) });
    case 'delete':
      await scheduler.remove(plan.current.id);
      return successResponse({ deleted_id: plan.current.id });
    case 'update': {
      let view = plan.current;
      if (plan.setup !== null) view = await scheduler.update(view.id, plan.setup, plan.paused);
      else if (plan.paused !== undefined) view = await scheduler.setPaused(view.id, plan.paused);
      return successResponse({ scheduled_chat: agentView(view) });
    }
  }
}

export async function handleScheduledRequest(request: { type: string; payload?: Payload }, deps: ScheduledRequestDeps): Promise<IpcResponse> {
  const plan = planOf(request, deps);
  if ('refused' in plan) return plan.refused;
  return run(plan.ok, deps.scheduler as Schedules);
}
