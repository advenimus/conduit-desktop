import type { ChatProvider, ChatTranscript } from "../../lib/chatEvents";
import type { ChatEffort } from "../../lib/chatContext";
import ModelButton from "./ModelButton";
import ModelMenu from "./ModelMenu";
import { buttonParts, chatMenu } from "./chatModelMenu";

/**
 * The chat's model, effort and provider, from one button in the message box. A new chat picks any
 * model of either provider; a started chat changes what its provider allows, and a model of the other
 * provider starts a new chat on it.
 */
export default function ChatModelPicker({ transcript, started, busy, onChooseModel, onChooseEffort, onSwitchProvider, onClosed }: {
  transcript: ChatTranscript;
  started: boolean;
  busy: boolean;
  onChooseModel: (model: string | null) => void;
  onChooseEffort: (effort: ChatEffort | null) => void;
  /** A model of the other provider: switches a new chat, or starts a new chat beside a started one. */
  onSwitchProvider: (provider: ChatProvider, model: string | null) => void;
  onClosed?: () => void;
}) {
  const parts = buttonParts(transcript);
  const { groups, effort } = chatMenu(transcript, { started, busy });
  const label = `Model: ${parts.provider}, ${parts.model}${parts.effort ? `, effort ${parts.effort}` : ""}`;
  return (
    <ModelButton
      provider={transcript.provider}
      parts={parts}
      label={label}
      title="Model and effort"
      onClosed={onClosed}
      data-cv-chat-model={transcript.model ?? ""}
      data-cv-chat-effort={transcript.effort ?? ""}
      menu={(close) => (
        <ModelMenu
          groups={groups}
          effort={effort}
          onPickModel={(provider, model) => {
            close();
            if (provider !== transcript.provider) onSwitchProvider(provider, model);
            else if (model !== transcript.model) onChooseModel(model);
          }}
          onPickEffort={(level) => {
            close();
            if (level !== effort?.value) onChooseEffort(level);
          }}
        />
      )}
    />
  );
}
