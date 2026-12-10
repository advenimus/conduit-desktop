import { Select } from "../ui";
import type { ChatTranscript, ModelChoice } from "../../lib/chatEvents";
import { keepsModel, modelChangesInChat, startingModelChoices } from "../../lib/chatContext";

const DEFAULT_LABELS = { claude: "Default model", codex: "Codex default" } as const;
const CLAUDE_WAITS = "The model can change once Claude Code has started, after your first message.";

function Fixed({ text, title }: { text: string; title: string }) {
  return (
    <span data-cv-chat-model="" title={title} className="flex h-6 max-w-48 items-center truncate rounded border border-card-border px-2 text-label text-ink-secondary">
      {text}
    </span>
  );
}

function Picker({ value, choices, defaultLabel, disabled, onChange }: {
  value: string;
  choices: readonly ModelChoice[];
  /** Shown as the first option, for the provider's default, when the list has no default of its own. */
  defaultLabel: string | null;
  disabled: boolean;
  onChange: (model: string | null) => void;
}) {
  return (
    <Select
      data-cv-chat-model=""
      aria-label="Model"
      wrapperClassName="w-fit! min-w-28 max-w-48 shrink-0"
      className="h-6 text-label"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)}
    >
      {defaultLabel !== null && <option value="">{defaultLabel}</option>}
      {choices.map((c) => (
        <option key={c.value} value={c.value} title={c.description}>
          {c.label}
        </option>
      ))}
    </Select>
  );
}

function labelOf(provider: ChatTranscript["provider"], model: string | null): string {
  if (model === null) return DEFAULT_LABELS[provider];
  return startingModelChoices(provider).find((c) => c.value === model)?.label ?? model;
}

/** The live list, with a model picked before the chat started kept in it when Claude Code does not name it. */
function withPicked(choices: readonly ModelChoice[], provider: ChatTranscript["provider"], model: string | null): readonly ModelChoice[] {
  if (model === null || choices.some((c) => c.value === model)) return choices;
  return [{ value: model, label: labelOf(provider, model) }, ...choices];
}

/**
 * The chat's model in its header. A new chat picks its model before the first message; a started Claude
 * chat changes it from the list its own Claude Code gave, and a Codex chat keeps the one it started with.
 */
export default function ChatModelControl({ transcript, started, onChoose }: {
  transcript: ChatTranscript;
  started: boolean;
  onChoose: (model: string | null) => void;
}) {
  const { provider, model, modelChoices } = transcript;
  if (!started) return <Picker value={model ?? ""} choices={startingModelChoices(provider)} defaultLabel={DEFAULT_LABELS[provider]} disabled={false} onChange={onChoose} />;
  if (!modelChangesInChat(provider)) return <Fixed text={labelOf(provider, model)} title={keepsModel(provider)} />;
  if (modelChoices.length === 0) return <Fixed text={labelOf(provider, model)} title={CLAUDE_WAITS} />;
  const choices = withPicked(modelChoices, provider, model);
  const hasDefault = choices.some((c) => c.value === "default");
  const value = model ?? (hasDefault ? "default" : "");
  return <Picker value={value} choices={choices} defaultLabel={hasDefault ? null : DEFAULT_LABELS[provider]} disabled={transcript.ended} onChange={onChoose} />;
}
