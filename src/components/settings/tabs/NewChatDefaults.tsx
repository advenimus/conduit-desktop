import { SectionHeader, Select, SettingsRow } from "../../ui";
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
          effort={levels.length === 0 ? null : { levels, offersDefault: defaultEffort(provider) === null, value: effort ?? defaultEffort(provider) }}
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
    <section data-cv-new-chat-defaults="" className="space-y-3">
      <SectionHeader title="New chats" description="What a new chat starts on. You can still change it in the chat before you send." />
      <SettingsRow title="Provider" description="Leave it on the last chat's provider to keep using whichever you chatted with last." className="border-0 py-0">
        <Select
          aria-label="Provider for new chats"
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
      </SettingsRow>
      {PROVIDERS.map((p) => (
        <SettingsRow
          key={p}
          title={`${PROVIDER_NAMES[p]} model and effort`}
          description="Each model keeps its own effort. A new scheduled chat starts here too."
          className="border-0 py-0"
        >
          <div className="flex">
            <ProviderDefault provider={p} defaults={defaults} onChange={change} />
          </div>
        </SettingsRow>
      ))}
    </section>
  );
}
