import { Select } from "../ui";
import type { ChatTranscript } from "../../lib/chatEvents";
import { defaultEffort, effortLabel, effortsFor, type ChatEffort } from "../../lib/chatContext";

const DEFAULT_VALUE = "";

/**
 * The chat's effort in its header, beside the model. It offers the levels the chat's provider and model
 * take, and is not shown for a model that takes none. A Claude chat can sit on Claude Code's own default;
 * a Codex chat runs on medium until another level is picked.
 */
export default function ChatEffortControl({ transcript, started, onChoose }: {
  transcript: ChatTranscript;
  started: boolean;
  onChoose: (effort: ChatEffort | null) => void;
}) {
  const { provider, model, modelChoices, effort, ended } = transcript;
  const levels = effortsFor(provider, model, started ? modelChoices : []);
  if (levels.length === 0) return null;
  const offersDefault = defaultEffort(provider) === null;
  const shown = effort ?? defaultEffort(provider);
  return (
    <Select
      data-cv-chat-effort=""
      aria-label="Effort"
      title="How hard the agent thinks before it answers"
      wrapperClassName="w-fit! min-w-28 max-w-48 shrink-0"
      className="h-6 text-label"
      value={shown ?? DEFAULT_VALUE}
      disabled={started && ended}
      onChange={(e) => onChoose(e.target.value === DEFAULT_VALUE ? null : (e.target.value as ChatEffort))}
    >
      {offersDefault && <option value={DEFAULT_VALUE}>Effort: Default</option>}
      {levels.map((level) => (
        <option key={level} value={level}>
          Effort: {effortLabel(level)}
        </option>
      ))}
    </Select>
  );
}
