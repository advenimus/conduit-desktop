import { useState } from "react";
import { invoke } from "../../../lib/electron";
import McpSetupDialog from "../../ai/McpSetupDialog";
import ProviderStatusList from "../ProviderStatusList";
import ChatScreenshotsSetting from "./ChatScreenshotsSetting";
import NewChatDefaults from "./NewChatDefaults";
import NotificationsSetting from "./NotificationsSetting";
import type { TabProps } from "../SettingsHelpers";
import { FolderIcon, PlugIcon } from "../../../lib/icons";
import { Button, IconButton, SectionHeader, Select, SettingsRow, Slider, Switch, TextInput } from "../../ui";
import { CAPTION, HINT, SECTION_LABEL } from "../settings-styles";
import type { ExternalAgentMode } from "../SettingsHelpers";

const EXTERNAL_AGENT_MODES: ReadonlyArray<{ value: ExternalAgentMode; label: string }> = [
  { value: "ask", label: "Ask" },
  { value: "ask_for_changes", label: "Ask for changes" },
  { value: "full_auto", label: "Full auto" },
];

function ModeHelp() {
  return (
    <>
      <span className="block">One mode for every external agent and every terminal chat.</span>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        <li>Ask: every action needs your OK, even looking.</li>
        <li>Ask for changes: looking is free, changes need your OK.</li>
        <li>Full auto: actions run without asking.</li>
      </ul>
      <span className="mt-1 block">Always-ask actions, like deleting an entry or revealing a secret, ask in every mode.</span>
    </>
  );
}

const ALLOW_EXTERNAL_AGENTS_HELP =
  "While on, any program running as you on this computer can use Conduit's tools, under the approval mode below. " +
  "Terminal chats do not need this on.";

const AUTO_DELETE_CHOICES: ReadonlyArray<{ days: number; label: string }> = [
  { days: 0, label: "Never" },
  { days: 30, label: "After 30 days" },
  { days: 90, label: "After 90 days" },
  { days: 180, label: "After 6 months" },
  { days: 365, label: "After 1 year" },
];

const AUTO_DELETE_HELP =
  "Deletes chats saved on this computer that have had no activity for this long. Pinned chats and chats running now are kept.";

export default function AiTab({ settings, setSettings }: TabProps) {
  const [showMcpSetup, setShowMcpSetup] = useState(false);

  return (
    <div className="space-y-4">
      <ProviderStatusList />

      <NewChatDefaults settings={settings} setSettings={setSettings} />

      <section className="space-y-3">
        <SectionHeader title="Chats" />
      <SettingsRow title="Delete old chats" description={AUTO_DELETE_HELP} className="border-0 py-0">
        <Select
          aria-label="Delete old chats"
          value={String(settings.chat_auto_delete_days ?? 0)}
          onChange={(e) => setSettings({ ...settings, chat_auto_delete_days: Number(e.target.value) })}
        >
          {AUTO_DELETE_CHOICES.map((choice) => (
            <option key={choice.days} value={String(choice.days)}>
              {choice.label}
            </option>
          ))}
        </Select>
      </SettingsRow>

      <ChatScreenshotsSetting />

      </section>

      <NotificationsSetting settings={settings} setSettings={setSettings} />

      <section className="space-y-3">
        <SectionHeader title="External agents" description="Programs outside Conduit, and terminal chats, that use its tools." />
      <SettingsRow
        title="Allow external agents"
        description={ALLOW_EXTERNAL_AGENTS_HELP}
        toggle={
          <Switch
            label="Allow external agents"
            checked={settings.allow_external_agents === true}
            onChange={(on) => setSettings({ ...settings, allow_external_agents: on })}
          />
        }
        className="border-0 py-0"
      />

      <SettingsRow
        title="Approval mode for terminal chats and external agents"
        description={<ModeHelp />}
        className="border-0 py-0"
      >
        <Select
          aria-label="External agent approval mode"
          value={settings.external_agent_mode ?? "ask_for_changes"}
          onChange={(e) => setSettings({ ...settings, external_agent_mode: e.target.value as ExternalAgentMode })}
        >
          {EXTERNAL_AGENT_MODES.map((mode) => (
            <option key={mode.value} value={mode.value}>
              {mode.label}
            </option>
          ))}
        </Select>
      </SettingsRow>

      {settings.allow_external_agents !== true && (
        <p data-cv-external-agents-off="" className={HINT}>
          External agents are turned off, so this mode applies to terminal chats only.
        </p>
      )}
      </section>

      <section className="space-y-4">
        <SectionHeader title="Terminal chats" description="How a chat that runs the provider's own program in a terminal starts and looks." />
      <div>
        <label htmlFor="ai-working-directory" className={`${SECTION_LABEL} mb-1`}>Default Working Directory</label>
        <div className="flex items-center gap-2">
          <TextInput
            id="ai-working-directory"
            value={settings.default_working_directory ?? ""}
            onChange={(e) => setSettings({ ...settings, default_working_directory: e.target.value || null })}
            placeholder="Leave empty for home directory"
          />
          <IconButton
            icon={FolderIcon}
            label="Browse"
            onClick={async () => {
              const folder = await invoke<string | null>("dialog_select_folder");
              if (folder) {
                setSettings({ ...settings, default_working_directory: folder });
              }
            }}
          />
        </div>
        <p className={`mt-1 ${HINT}`}>
          Starting directory for agent sessions.
        </p>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div>
          <label className={SECTION_LABEL}>MCP Server Setup</label>
          <p className={`mt-0.5 ${HINT}`}>
            Show the commands to connect each CLI agent to Conduit's MCP server.
          </p>
        </div>
        <Button icon={PlugIcon} onClick={() => setShowMcpSetup(true)} className="shrink-0">
          Show setup commands
        </Button>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <label htmlFor="ai-terminal-font-size" className={SECTION_LABEL}>Agent terminal font size</label>
          <span className={CAPTION}>{settings.cli_font_size}px</span>
        </div>
        <Slider
          id="ai-terminal-font-size"
          min={10}
          max={24}
          value={settings.cli_font_size}
          onChange={(e) => {
            const size = parseInt(e.target.value);
            setSettings({ ...settings, cli_font_size: size });
            document.dispatchEvent(new CustomEvent("conduit:terminal-font-size-change", { detail: { fontSize: size } }));
          }}
          marks={["10px", "", "24px"]}
        />
      </div>

      </section>

      {showMcpSetup && <McpSetupDialog onClose={() => setShowMcpSetup(false)} />}
    </div>
  );
}
