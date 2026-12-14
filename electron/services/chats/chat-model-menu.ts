// What the model button's menu offers for a chat: its provider's models, its effort and the other
// provider. Pure: no Node or DOM imports, so the desktop's menu and the phone's (over the chat link)
// show the same choices under the same rules.

import type { ChatProvider, ChatTranscript, ModelChoice } from './chat-events.js';
import { defaultEffort, effortLabel, effortsFor, type ChatEffort } from './chat-effort.js';
import { startingModelChoices } from './chat-models.js';

export const PROVIDER_NAMES = { claude: 'Claude', codex: 'Codex' } as const;
export const PROVIDERS: readonly ChatProvider[] = ['claude', 'codex'];
export const OTHER_PROVIDER = { claude: 'codex', codex: 'claude' } as const;
export const CLAUDE_WAITS = 'The model can change once Claude Code has started, after your first message.';
const ENDED = 'This chat no longer runs here, so its model and effort stay as they were.';

export const EFFORT_HINT = 'Higher effort means more thorough answers, but takes longer and uses your limits faster.';
export const NO_EFFORT = 'This model has no effort setting.';
export const DEFAULT_EFFORT_LABEL = 'Default';
export const RECOMMENDED_TAG = 'Recommended';
export const MAX_EFFORT_TAG = 'Uses limits fastest';

/** One model in the menu; `value` null is the provider's own default. */
export interface ModelRow {
  value: string | null;
  label: string;
  description?: string;
  disabled?: boolean;
  /** An older model, listed under "More models". */
  more?: boolean;
}

export interface ModelGroup {
  provider: ChatProvider;
  rows: readonly ModelRow[];
  /** The row ticked; undefined: none in this group. */
  checked?: string | null;
  /** A line under the group, for example why its models do not change. */
  note?: string | null;
  signIn?: string | null;
}

export interface EffortPart {
  levels: readonly ChatEffort[];
  value: ChatEffort | null;
  disabled?: boolean;
}

/** One entry of the Effort side menu, with its tag: the provider's recommended level, or Max's warning. */
export interface EffortOption {
  value: ChatEffort | null;
  label: string;
  tag?: typeof RECOMMENDED_TAG | typeof MAX_EFFORT_TAG;
}

const DEFAULT_ROWS: Record<ChatProvider, Omit<ModelRow, 'value'>> = {
  claude: { label: 'Default', description: 'The model Claude Code picks for your plan' },
  codex: { label: 'Default', description: 'The model Codex picks' },
};

/** The Effort entries for these levels: Default first where the provider has one, then each level. */
export function effortOptions(provider: ChatProvider, levels: readonly ChatEffort[]): EffortOption[] {
  const recommended = defaultEffort(provider);
  const entries: Array<{ value: ChatEffort | null; label: string }> = [
    ...(recommended === null ? [{ value: null, label: DEFAULT_EFFORT_LABEL }] : []),
    ...levels.map((level) => ({ value: level, label: effortLabel(level) })),
  ];
  return entries.map((entry) => {
    if (entry.value === recommended) return { ...entry, tag: RECOMMENDED_TAG };
    if (entry.value === 'max') return { ...entry, tag: MAX_EFFORT_TAG };
    return entry;
  });
}

/** The provider's default and the models a new chat on it offers. */
export function startingRows(provider: ChatProvider, disabled = false): ModelRow[] {
  return [
    { value: null, ...DEFAULT_ROWS[provider], disabled },
    ...startingModelChoices(provider).map((c) => ({ value: c.value, label: c.label, description: c.description, disabled })),
  ];
}

/** A model's name: from the chat's live list, else the starting list, else its id; null is the default. */
export function modelLabel(provider: ChatProvider, model: string | null, live: readonly ModelChoice[] = []): string {
  if (model === null) return DEFAULT_ROWS[provider].label;
  return live.find((c) => c.value === model)?.label ?? startingModelChoices(provider).find((c) => c.value === model)?.label ?? model;
}

// Claude Code names its current models by alias (opus, sonnet, haiku, fable) and older ones by full id.
const ALIAS = /^[a-z]+(\[1m\])?$/;

/** Older models go behind "More models" when the list names current ones by alias. */
function olderMarked(rows: ModelRow[]): ModelRow[] {
  const isAlias = (row: ModelRow) => row.value === null || ALIAS.test(row.value);
  if (!rows.some((r) => isAlias(r) && r.value !== null && r.value !== 'default')) return rows;
  return rows.map((r) => (isAlias(r) ? r : { ...r, more: true }));
}

/** The list, with the model the chat runs on kept in it when the provider does not name it. */
function withPicked(t: ChatTranscript, listed: readonly ModelChoice[]): readonly ModelChoice[] {
  if (t.model === null || listed.some((c) => c.value === t.model)) return listed;
  return [{ value: t.model, label: modelLabel(t.provider, t.model) }, ...listed];
}

/**
 * What a started chat can change to: the models its provider listed. Claude lists them once its Claude
 * Code started; Codex, when its app-server answered, else the models of the tested Codex version.
 */
function listedModels(t: ChatTranscript): readonly ModelChoice[] {
  if (t.modelChoices.length > 0 || t.provider === 'claude') return t.modelChoices;
  return startingModelChoices(t.provider);
}

/**
 * The provider's default as a row: Claude Code takes it back mid-chat; a Codex turn only names a model,
 * so Codex's default stays listed only while the chat runs on it.
 */
function defaultRow(t: ChatTranscript, choices: readonly ModelChoice[]): boolean {
  if (choices.some((c) => c.value === 'default')) return false;
  return t.provider === 'claude' || t.model === null;
}

/** The chat's own provider: every model before it starts; once started, what that provider can change to. */
function ownGroup(t: ChatTranscript, started: boolean): ModelGroup {
  const base = { provider: t.provider, signIn: t.signIn };
  if (!started) return { ...base, rows: startingRows(t.provider), checked: t.model };
  const listed = listedModels(t);
  if (listed.length === 0) return { ...base, rows: [{ value: t.model, label: modelLabel(t.provider, t.model) }], checked: t.model, note: CLAUDE_WAITS };
  const choices = withPicked(t, listed);
  const hasDefault = choices.some((c) => c.value === 'default');
  const rows: ModelRow[] = [
    ...(defaultRow(t, choices) ? [{ value: null, ...DEFAULT_ROWS[t.provider], disabled: t.ended }] : []),
    ...choices.map((c) => ({ value: c.value, label: c.label, description: c.description, disabled: t.ended })),
  ];
  return { ...base, rows: olderMarked(rows), checked: t.model ?? (hasDefault ? 'default' : null), note: t.ended ? ENDED : null };
}

/** The other provider: picked before the start it switches the chat; after, it starts a new chat. */
function otherGroup(provider: ChatProvider, started: boolean, busy: boolean, hasMessages: boolean): ModelGroup {
  const name = PROVIDER_NAMES[provider];
  if (!started) return { provider, rows: startingRows(provider) };
  const note = busy
    ? `Wait for the reply to finish to switch to ${name}.`
    : hasMessages
      ? `${name} can't pick up this chat as it is. Picking a ${name} model starts a new ${name} chat with a summary of this one.`
      : `Starts a new ${name} chat.`;
  return { provider, rows: startingRows(provider, busy), note };
}

export interface ChatMenuState {
  groups: ModelGroup[];
  effort: EffortPart | null;
}

/** What the model button's menu shows for a chat: the chat's own provider first. */
export function chatMenu(t: ChatTranscript, { started, busy }: { started: boolean; busy: boolean }): ChatMenuState {
  const hasMessages = t.messages.length > 0;
  const groups = [ownGroup(t, started), ...PROVIDERS.filter((p) => p !== t.provider).map((p) => otherGroup(p, started, busy, hasMessages))];
  const levels = effortsFor(t.provider, t.model, started ? t.modelChoices : []);
  const effort: EffortPart | null =
    levels.length === 0 ? null : { levels, value: t.effort ?? defaultEffort(t.provider), disabled: started && t.ended };
  return { groups, effort };
}

/** The model button's words: provider, model, and the effort when it is not the provider's default. */
export function buttonParts(t: ChatTranscript): { provider: string; model: string; effort: string | null } {
  const shownEffort = t.effort !== null && t.effort !== defaultEffort(t.provider) ? effortLabel(t.effort) : null;
  return { provider: PROVIDER_NAMES[t.provider], model: modelLabel(t.provider, t.model, t.modelChoices), effort: shownEffort };
}
