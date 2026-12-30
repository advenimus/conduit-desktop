import type { ChatProvider, ChatTranscript } from "../../lib/chatEvents";
import type { ChatEffort } from "../../lib/chatContext";
import ModelButton from "./ModelButton";
import ModelMenu from "./ModelMenu";
import { buttonParts, chatMenu } from "./chatModelMenu";

/**
 * The chat's model, effort and provider, from one button in the message box. A new chat picks any
 * model of either provider; a started chat keeps its provider and changes what that provider allows.
 */
export default function ChatModelPicker({ transcript, started, onChooseModel, onChooseEffort, onSwitchProvider, onClosed }: {
  transcript: ChatTranscript;
  started: boolean;
  onChooseModel: (model: string | null) => void;
  onChooseEffort: (effort: ChatEffort | null) => void;
  /** A model of the other provider, offered only before the chat starts: switches the new chat to it. */
  onSwitchProvider: (provider: ChatProvider, model: string | null) => void;
  onClosed?: () => void;
}) {
  const parts = buttonParts(transcript);
  const { groups, effort } = chatMenu(transcript, { started });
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
