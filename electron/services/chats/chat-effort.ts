// How hard a chat's agent thinks, per provider. Pure: no Node or DOM imports, so both sides share it.
//
// Claude Code takes `--effort <low|medium|high|xhigh|max>` (the Agent SDK's `effort` option) when its
// process starts and `applyFlagSettings({ effortLevel })` between replies. Which levels a model takes
// is in its own list (the Agent SDK's supportedModels): the current models take all five, Opus 4.6 and
// Sonnet 4.6 leave out xhigh, and Haiku 4.5 takes none. A chat that does not name one leaves it to
// Claude Code's own default for the model.
// Codex takes `model_reasoning_effort` in a thread's config and `effort` on each turn, from the levels
// its model catalog names for the model: low, medium, high, xhigh and max on every model it lists.
// Conduit's Codex chats run on medium unless the user picks another.

import type { ChatProvider, ModelChoice } from './chat-events.js';
import { startingModelChoices } from './chat-models.js';

export type ChatEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export const EFFORT_LEVELS: readonly ChatEffort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

const LABELS: Record<ChatEffort, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };

const NOT_OFFERED = 'That effort is not offered.';

export function effortLabel(effort: ChatEffort): string {
  return LABELS[effort];
}

const isEffort = (value: unknown): value is ChatEffort => typeof value === 'string' && (EFFORT_LEVELS as readonly string[]).includes(value);

/** The effort a chat runs at when none is picked: Claude Code's own (null), or Codex's medium. */
export function defaultEffort(provider: ChatProvider): ChatEffort | null {
  return provider === 'codex' ? 'medium' : null;
}

const PROVIDER_NAMES: Record<ChatProvider, string> = { claude: 'Claude', codex: 'Codex' };

/** Why the effort of a chat on this provider does not change. */
export function keepsEffort(provider: ChatProvider): string {
  return `A ${PROVIDER_NAMES[provider]} chat keeps the effort it started with. Start a new chat to use another effort.`;
}

/**
 * The levels the chat's model accepts. `modelChoices` is the live list of a started chat (empty before
 * that); a model it does not name takes every level.
 */
export function effortsFor(provider: ChatProvider, model: string | null, modelChoices: readonly ModelChoice[]): readonly ChatEffort[] {
  const choices = modelChoices.length > 0 ? modelChoices : startingModelChoices(provider);
  const named = model ?? (choices.some((c) => c.value === 'default') ? 'default' : null);
  const found = named === null ? undefined : choices.find((c) => c.value === named);
  return found?.efforts ?? EFFORT_LEVELS;
}

/** A level a request names: null for the default; anything that is not a level throws a message for the user. */
export function readLevel(raw: unknown): ChatEffort | null {
  if (raw === undefined || raw === null) return null;
  if (!isEffort(raw)) throw new Error(NOT_OFFERED);
  return raw;
}

/** An effort a request names: null for the default, else a level the chat's model accepts; throws a message for the user. */
export function readEffort(provider: ChatProvider, raw: unknown, model: string | null, modelChoices: readonly ModelChoice[] = []): ChatEffort | null {
  const level = readLevel(raw);
  if (level !== null && !effortsFor(provider, model, modelChoices).includes(level)) throw new Error(NOT_OFFERED);
  return level;
}

/** An effort read back from a saved chat or scheduled chat: a known level, else the default. */
export function usableEffort(raw: unknown): ChatEffort | null {
  return isEffort(raw) ? raw : null;
}
