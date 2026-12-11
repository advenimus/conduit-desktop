import type { ChatProvider, ChatTranscript, ModelChoice } from "../../lib/chatEvents";
import { defaultEffort, effortLabel, effortsFor, keepsModel, modelChangesInChat, startingModelChoices } from "../../lib/chatContext";
import type { EffortPart, ModelGroup, ModelRow } from "./ModelMenu";
import { PROVIDER_NAMES } from "./ModelMenu";

export const PROVIDERS: readonly ChatProvider[] = ["claude", "codex"];
export const OTHER_PROVIDER = { claude: "codex", codex: "claude" } as const;
export const CLAUDE_WAITS = "The model can change once Claude Code has started, after your first message.";
const ENDED = "This chat no longer runs here, so its model and effort stay as they were.";

const DEFAULT_ROWS: Record<ChatProvider, Omit<ModelRow, "value">> = {
  claude: { label: "Default", description: "The model Claude Code picks for your plan" },
  codex: { label: "Default", description: "The model Codex picks" },
};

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
  if (!rows.some((r) => isAlias(r) && r.value !== null && r.value !== "default")) return rows;
  return rows.map((r) => (isAlias(r) ? r : { ...r, more: true }));
}

/** The live list, with a model picked before the chat started kept in it when Claude Code does not name it. */
function withPicked(t: ChatTranscript): readonly ModelChoice[] {
  if (t.model === null || t.modelChoices.some((c) => c.value === t.model)) return t.modelChoices;
  return [{ value: t.model, label: modelLabel(t.provider, t.model) }, ...t.modelChoices];
}

/** The chat's own provider: every model before it starts; once started, what that provider can change to. */
function ownGroup(t: ChatTranscript, started: boolean): ModelGroup {
  const base = { provider: t.provider, signIn: t.signIn };
  if (!started) return { ...base, rows: startingRows(t.provider), checked: t.model };
  const current: ModelRow = { value: t.model, label: modelLabel(t.provider, t.model, t.modelChoices) };
  if (!modelChangesInChat(t.provider)) return { ...base, rows: [current], checked: t.model, note: keepsModel(t.provider) };
  if (t.modelChoices.length === 0) return { ...base, rows: [current], checked: t.model, note: CLAUDE_WAITS };
  const choices = withPicked(t);
  const hasDefault = choices.some((c) => c.value === "default");
  const rows: ModelRow[] = [
    ...(hasDefault ? [] : [{ value: null, ...DEFAULT_ROWS[t.provider], disabled: t.ended }]),
    ...choices.map((c) => ({ value: c.value, label: c.label, description: c.description, disabled: t.ended })),
  ];
  return { ...base, rows: olderMarked(rows), checked: t.model ?? (hasDefault ? "default" : null), note: t.ended ? ENDED : null };
}

/** The other provider: picked before the start it switches the chat; after, it starts a new chat. */
function otherGroup(provider: ChatProvider, started: boolean, busy: boolean, hasMessages: boolean): ModelGroup {
  const name = PROVIDER_NAMES[provider];
  if (!started) return { provider, rows: startingRows(provider) };
  const note = busy ? `Wait for the reply to finish to switch to ${name}.` : hasMessages ? `Starts a new ${name} chat with a summary of this one.` : `Starts a new ${name} chat.`;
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
    levels.length === 0 ? null : { levels, offersDefault: defaultEffort(t.provider) === null, value: t.effort ?? defaultEffort(t.provider), disabled: started && t.ended };
  return { groups, effort };
}

/** The model button's words: provider, model, and the effort when it is not the provider's default. */
export function buttonParts(t: ChatTranscript): { provider: string; model: string; effort: string | null } {
  const shownEffort = t.effort !== null && t.effort !== defaultEffort(t.provider) ? effortLabel(t.effort) : null;
  return { provider: PROVIDER_NAMES[t.provider], model: modelLabel(t.provider, t.model, t.modelChoices), effort: shownEffort };
}
