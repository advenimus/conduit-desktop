import { Select, SettingsRow } from "../../ui";
import { ROW_SELECT } from "../settings-styles";
import { RowActions, SettingsSection } from "../SettingsSection";
import type { ChatProvider } from "../../../lib/chatEvents";
import {
  defaultEffort,
  defaultEffortFor,
  effortLabel,
  effortsFor,
  readChatDefaults,
  withDefaultEffort,
  withDefaultModel,
  withDefaultProvider,
  type ChatDefaults,
} from "../../../lib/chatContext";
import ModelButton from "../../chat/ModelButton";
import ModelMenu, { PROVIDER_NAMES } from "../../chat/ModelMenu";
import { PROVIDERS, modelLabel, startingRows } from "../../chat/chatModelMenu";
import type { TabProps } from "../SettingsHelpers";

const LAST_USED = "";

function ProviderDefault({ provider, defaults, onChange }: { provider: ChatProvider; defaults: ChatDefaults; onChange: (next: ChatDefaults) => void }) {
  const model = defaults.models[provider];
  const effort = defaultEffortFor(defaults, provider, model);
  const parts = { provider: PROVIDER_NAMES[provider], model: modelLabel(provider, model), effort: effort === null ? null : effortLabel(effort) };
  const levels = effortsFor(provider, model, []);
  return (
    <ModelButton
      provider={provider}
      parts={parts}
      label={`New ${parts.provider} chats: ${parts.model}${parts.effort ? `, effort ${parts.effort}` : ""}`}
      data-cv-chat-default={provider}
      menu={(close) => (
        <ModelMenu
          groups={[{ provider, rows: startingRows(provider), checked: model }]}
          effort={levels.length === 0 ? null : { levels, value: effort ?? defaultEffort(provider) }}
          onPickModel={(_p, next) => {
            close();
            onChange(withDefaultModel(defaults, provider, next));
          }}
          onPickEffort={(level) => {
            close();
            onChange(withDefaultEffort(defaults, provider, model, level === defaultEffort(provider) ? null : level));
          }}
        />
      )}
    />
  );
}

/** Settings > AI > New chats: the provider, model and effort a new chat starts on. */
export default function NewChatDefaults({ settings, setSettings }: Pick<TabProps, "settings" | "setSettings">) {
  const defaults = readChatDefaults(settings.chat_defaults);
  const change = (next: ChatDefaults) => setSettings((s) => ({ ...s, chat_defaults: next }));
  return (
    <SettingsSection data-cv-new-chat-defaults="" title="New chats" description="New scheduled chats start on these too.">
      <SettingsRow
        title="Provider"
        toggle={
          <Select
            aria-label="Provider for new chats"
            wrapperClassName={ROW_SELECT}
            value={defaults.provider ?? LAST_USED}
            onChange={(e) => change(withDefaultProvider(defaults, e.target.value === LAST_USED ? null : (e.target.value as ChatProvider)))}
          >
            <option value={LAST_USED}>The last chat's provider</option>
            {PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {PROVIDER_NAMES[p]}
              </option>
            ))}
          </Select>
        }
      />
      {PROVIDERS.map((p) => (
        <SettingsRow
          key={p}
          title={`${PROVIDER_NAMES[p]} model and effort`}
          titleAside={
            <RowActions>
              <ProviderDefault provider={p} defaults={defaults} onChange={change} />
            </RowActions>
          }
        />
      ))}
    </SettingsSection>
  );
}
