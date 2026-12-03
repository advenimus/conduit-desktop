import { Select } from "../ui";
import type { ChatTranscript, ModelChoice } from "../../lib/chatEvents";
import { CODEX_MODEL_CHOICES, keepsModel, modelChangesInChat } from "../../lib/chatContext";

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
      wrapperClassName="w-auto max-w-48"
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

/**
 * The chat's model in its header. A Claude chat changes model from the list its own Claude Code gave;
 * a Codex chat picks one before it starts and keeps it.
 */
export default function ChatModelControl({ transcript, started, onChoose }: {
  transcript: ChatTranscript;
  started: boolean;
  onChoose: (model: string | null) => void;
}) {
  const { provider, model, modelChoices } = transcript;
  if (!modelChangesInChat(provider)) {
    if (started) return <Fixed text={model ?? DEFAULT_LABELS[provider]} title={keepsModel(provider)} />;
    return <Picker value={model ?? ""} choices={CODEX_MODEL_CHOICES} defaultLabel={DEFAULT_LABELS[provider]} disabled={false} onChange={onChoose} />;
  }
  if (modelChoices.length === 0) return <Fixed text={DEFAULT_LABELS[provider]} title={CLAUDE_WAITS} />;
  const hasDefault = modelChoices.some((c) => c.value === "default");
  const value = model ?? (hasDefault ? "default" : "");
  return <Picker value={value} choices={modelChoices} defaultLabel={hasDefault ? null : DEFAULT_LABELS[provider]} disabled={transcript.ended} onChange={onChoose} />;
}
