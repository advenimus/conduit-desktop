// What a new chat starts on, as Settings > Chats and agents > New chats keeps it. Pure: no Node or DOM imports, so both sides share it.
//
// The provider is the one the last chat shown used unless one is set. Each provider keeps a model (null:
// the provider's own default) and an effort per model, so picking Opus in a new chat brings Opus's effort.
// Unset values start a chat as before these settings existed: the provider's default model and effort.

import type { ChatProvider } from './chat-events.js';
import { effortsFor, usableEffort, type ChatEffort } from './chat-effort.js';
import { startingModelChoices } from './chat-models.js';

export interface ChatDefaults {
  /** The provider a new chat starts on; null: the one the last chat shown used. */
  provider: ChatProvider | null;
  /** The model a new chat on each provider starts on; null: the provider's own default. */
  models: Record<ChatProvider, string | null>;
  /** The effort per provider and model, keyed by the model's value (DEFAULT_MODEL_KEY for the provider's default). */
  efforts: Record<ChatProvider, Readonly<Record<string, ChatEffort>>>;
}

export const DEFAULT_MODEL_KEY = 'default';

export const NO_CHAT_DEFAULTS: ChatDefaults = Object.freeze({
  provider: null,
  models: Object.freeze({ claude: null, codex: null }),
  efforts: Object.freeze({ claude: Object.freeze({}), codex: Object.freeze({}) }),
});

const PROVIDERS: readonly ChatProvider[] = ['claude', 'codex'];

const keyOf = (model: string | null) => model ?? DEFAULT_MODEL_KEY;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function knownModel(provider: ChatProvider, raw: unknown): string | null {
  return typeof raw === 'string' && startingModelChoices(provider).some((c) => c.value === raw) ? raw : null;
}

function knownEfforts(provider: ChatProvider, raw: unknown): Record<string, ChatEffort> {
  if (!isRecord(raw)) return {};
  const kept: Record<string, ChatEffort> = {};
  for (const [key, value] of Object.entries(raw)) {
    const model = key === DEFAULT_MODEL_KEY ? null : knownModel(provider, key);
    if (key !== DEFAULT_MODEL_KEY && model === null) continue;
    const effort = usableEffort(value);
    if (effort !== null && effortsFor(provider, model, []).includes(effort)) kept[key] = effort;
  }
  return kept;
}

/** The defaults as saved; anything unknown (a model no longer offered, a level the model does not take) reads as unset. */
export function readChatDefaults(raw: unknown): ChatDefaults {
  if (!isRecord(raw)) return NO_CHAT_DEFAULTS;
  const models = isRecord(raw.models) ? raw.models : {};
  const efforts = isRecord(raw.efforts) ? raw.efforts : {};
  return {
    provider: PROVIDERS.includes(raw.provider as ChatProvider) ? (raw.provider as ChatProvider) : null,
    models: { claude: knownModel('claude', models.claude), codex: knownModel('codex', models.codex) },
    efforts: { claude: knownEfforts('claude', efforts.claude), codex: knownEfforts('codex', efforts.codex) },
  };
}

/** The effort a new chat on this provider and model starts at; null: the provider's default. */
export function defaultEffortFor(defaults: ChatDefaults, provider: ChatProvider, model: string | null): ChatEffort | null {
  return defaults.efforts[provider][keyOf(model)] ?? null;
}

/** The model and effort a new chat on this provider starts on. */
export function startingChoice(defaults: ChatDefaults, provider: ChatProvider): { model: string | null; effort: ChatEffort | null } {
  const model = defaults.models[provider];
  return { model, effort: defaultEffortFor(defaults, provider, model) };
}

export function withDefaultProvider(defaults: ChatDefaults, provider: ChatProvider | null): ChatDefaults {
  return { ...defaults, provider };
}

export function withDefaultModel(defaults: ChatDefaults, provider: ChatProvider, model: string | null): ChatDefaults {
  return { ...defaults, models: { ...defaults.models, [provider]: model } };
}

/** The effort a new chat on this provider and model starts at; null clears it back to the provider's default. */
export function withDefaultEffort(defaults: ChatDefaults, provider: ChatProvider, model: string | null, effort: ChatEffort | null): ChatDefaults {
  const { [keyOf(model)]: _old, ...rest } = defaults.efforts[provider];
  const efforts = effort === null ? rest : { ...rest, [keyOf(model)]: effort };
  return { ...defaults, efforts: { ...defaults.efforts, [provider]: efforts } };
}
