import { useRef, useState } from "react";
import { Button, Popover, Select, SettingsRow } from "../../ui";
import { SettingsSection } from "../SettingsSection";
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
import ModelMenu, { PROVIDER_NAMES } from "../../chat/ModelMenu";
import { PROVIDERS, modelLabel, startingRows } from "../../chat/chatModelMenu";
import type { TabProps } from "../SettingsHelpers";

const LAST_USED = "";

/** The provider's model and effort as a 208px settings control that opens the chat's own model menu. */
function ProviderDefault({ provider, defaults, onChange }: { provider: ChatProvider; defaults: ChatDefaults; onChange: (next: ChatDefaults) => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const model = defaults.models[provider];
  const effort = defaultEffortFor(defaults, provider, model);
  const modelName = modelLabel(provider, model);
  const effortName = effort === null ? null : effortLabel(effort);
  const levels = effortsFor(provider, model, []);
  const close = () => setOpen(false);
  return (
    <>
      <Button
        ref={anchor}
        variant="secondary"
        iconEnd="chevronDown"
        aria-label={`New ${PROVIDER_NAMES[provider]} chats: ${modelName}${effortName ? `, effort ${effortName}` : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        data-cv-chat-default={provider}
        onClick={() => setOpen(!open)}
        className="w-52 shrink-0"
      >
        <span className="min-w-0 flex-1 truncate text-left">{effortName ? `${modelName}, ${effortName}` : modelName}</span>
      </Button>
      <Popover anchorRef={anchor} open={open} onClose={close} padding={false} placement="bottom-end">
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
      </Popover>
    </>
  );
}

/** Settings > Chats and agents > New chats: the provider, model and effort a new chat starts on. */
export default function NewChatDefaults({ settings, setSettings }: Pick<TabProps, "settings" | "setSettings">) {
  const defaults = readChatDefaults(settings.chat_defaults);
  const change = (next: ChatDefaults) => setSettings((s) => ({ ...s, chat_defaults: next }));
  return (
    <SettingsSection data-cv-new-chat-defaults="" title="New chats" description="New scheduled chats start on these too.">
      <SettingsRow
        title="Provider"
        control={
          <Select
            aria-label="Provider for new chats"
            width="md"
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
          control={
            <ProviderDefault provider={p} defaults={defaults} onChange={change} />
          }
        />
      ))}
    </SettingsSection>
  );
}
