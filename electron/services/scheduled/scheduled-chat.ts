// One scheduled chat: what it says to the agent, on which provider and model, in which approval mode,
// with which vaults, and when it runs. Read field by field from the window and from the disk.

import type { ChatProvider } from '../chats/chat-events.js';
import { isChatId } from '../chats/chat-record.js';
import { readEffort, usableEffort } from '../chats/chat-effort.js';
import { chosenReach, readReach } from '../chats/vault-reach.js';
import { savedMode, type ApprovalMode } from '../ai/approval-mode.js';
import { FULL_AUTO_LOCKED } from '../ai/full-auto-lock.js';
import { readTiming, type ScheduleTiming } from './schedule-timing.js';
import type { ScheduledChat, ScheduledChatSetup } from './scheduled-view.js';

export type { ScheduledChat, ScheduledChatSetup };

export const NAME_MAX = 80;
export const INSTRUCTIONS_MAX = 20_000;
const MODEL_MAX = 100;
const PROVIDERS: readonly ChatProvider[] = ['claude', 'codex'];

const fieldsOf = (raw: unknown): Record<string, unknown> => (raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {});
const isMode = (value: unknown): value is ApprovalMode => typeof value === 'string' && savedMode(value, 'ask') === value;
const isModel = (value: unknown): value is string | null => value === null || (typeof value === 'string' && value.trim() !== '' && value.length <= MODEL_MAX);

function nameOf(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (name === '') throw new Error('Name the scheduled chat.');
  if (name.length > NAME_MAX) throw new Error(`The name is longer than ${NAME_MAX} characters.`);
  return name;
}

function instructionsOf(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '') throw new Error('Say what the scheduled chat should do.');
  if (raw.length > INSTRUCTIONS_MAX) throw new Error(`The instructions are longer than ${INSTRUCTIONS_MAX} characters.`);
  return raw;
}

function memoryOffOf(raw: unknown): boolean {
  if (raw !== undefined && typeof raw !== 'boolean') throw new Error('Say whether the scheduled chat runs with memory off.');
  return raw === true;
}

function timingOf(raw: unknown, now: number): ScheduleTiming {
  const fields = fieldsOf(raw);
  // An hours schedule counts from when it is set, never from a time the window names.
  const timing = readTiming(fields.kind === 'hours' ? { ...fields, from: now } : raw);
  if (!timing) throw new Error('Say when the scheduled chat runs.');
  return timing;
}

/**
 * A scheduled chat's setup as the window sends it; throws a message for the user. `reach` is "all" or
 * the ids of open vaults, named as `vaultName` names them now (null: not open). `mayFullAuto`: Full auto
 * is allowed, or the scheduled chat being changed is already set to it.
 */
export function scheduledInput(raw: unknown, vaultName: (vaultId: string) => string | null, now: number, mayFullAuto: boolean): ScheduledChatSetup {
  const r = fieldsOf(raw);
  const name = nameOf(r.name);
  const instructions = instructionsOf(r.instructions);
  if (!PROVIDERS.includes(r.provider as ChatProvider)) throw new Error('Unknown chat provider.');
  const model = r.model ?? null;
  if (!isModel(model)) throw new Error('No model was named.');
  if (!isMode(r.approvalMode)) throw new Error('That is not an approval mode.');
  if (r.approvalMode === 'full_auto' && !mayFullAuto) throw new Error(FULL_AUTO_LOCKED);
  return {
    name,
    instructions,
    provider: r.provider as ChatProvider,
    model,
    effort: readEffort(r.provider as ChatProvider, r.effort, model),
    approvalMode: r.approvalMode,
    reach: chosenReach(r.reach, vaultName),
    memoryOff: memoryOffOf(r.memoryOff),
    timing: timingOf(r.timing, now),
  };
}

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** A scheduled chat as the disk keeps it; null when it is damaged. A damaged reach reads as no vault. */
export function readScheduledChat(raw: unknown): ScheduledChat | null {
  if (raw === null || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const timing = readTiming(r.timing);
  const named = typeof r.name === 'string' && r.name !== '' && r.name.length <= NAME_MAX;
  const told = typeof r.instructions === 'string' && r.instructions !== '' && r.instructions.length <= INSTRUCTIONS_MAX;
  if (!isChatId(r.id) || (r.ownerId !== null && typeof r.ownerId !== 'string') || !named || !told) return null;
  if (!PROVIDERS.includes(r.provider as ChatProvider) || !isModel(r.model) || !isMode(r.approvalMode) || !timing) return null;
  if (r.memoryOff !== undefined && typeof r.memoryOff !== 'boolean') return null;
  if (typeof r.paused !== 'boolean' || !isTime(r.createdAt) || !isTime(r.since)) return null;
  if (r.lastRunChatId !== null && !isChatId(r.lastRunChatId)) return null;
  return {
    id: r.id,
    ownerId: r.ownerId as string | null,
    name: r.name as string,
    instructions: r.instructions as string,
    provider: r.provider as ChatProvider,
    model: r.model,
    effort: usableEffort(r.effort),
    approvalMode: r.approvalMode,
    reach: readReach(r.reach),
    memoryOff: r.memoryOff === true,
    timing,
    paused: r.paused,
    createdAt: r.createdAt,
    since: r.since,
    lastRunChatId: r.lastRunChatId as string | null,
  };
}
