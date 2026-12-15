import { useState } from "react";
import { invoke } from "../../../lib/electron";
import McpSetupDialog from "../../ai/McpSetupDialog";
import ProviderStatusList from "../ProviderStatusList";
import AgentActivitySetting from "./AgentActivitySetting";
import ChatScreenshotsSetting from "./ChatScreenshotsSetting";
import NewChatDefaults from "./NewChatDefaults";
import NotificationsSetting from "./NotificationsSetting";
import type { TabProps } from "../SettingsHelpers";
import { FolderIcon } from "../../../lib/icons";
import { Button, IconButton, Select, SettingsRow, Slider, Switch, TextInput } from "../../ui";
import { CAPTION, HINT } from "../settings-styles";
import { SettingsSection } from "../SettingsSection";
import type { ExternalAgentMode } from "../SettingsHelpers";

const EXTERNAL_AGENT_MODES: ReadonlyArray<{ value: ExternalAgentMode; label: string }> = [
  { value: "ask", label: "Ask" },
  { value: "ask_for_changes", label: "Ask for changes" },
  { value: "full_auto", label: "Full auto" },
];

const AUTO_DELETE_CHOICES: ReadonlyArray<{ days: number; label: string }> = [
  { days: 0, label: "Never" },
  { days: 30, label: "After 30 days" },
  { days: 90, label: "After 90 days" },
  { days: 180, label: "After 6 months" },
  { days: 365, label: "After 1 year" },
];

export default function AiTab({ settings, setSettings, onClose }: TabProps) {
  const [showMcpSetup, setShowMcpSetup] = useState(false);

  return (
    <div className="space-y-6">
      <ProviderStatusList />

      <NewChatDefaults settings={settings} setSettings={setSettings} />

      <SettingsSection title="Chats">
        <SettingsRow
          title="Name chats automatically"
          description="A small model on your own plan names each new chat from its first message."
          toggle={
            <Switch
              label="Name chats automatically"
              data-cv-name-chats-setting=""
              checked={settings.name_chats_automatically !== false}
              onChange={(on) => setSettings({ ...settings, name_chats_automatically: on })}
            />
          }
        />
        <SettingsRow
          title="Delete old chats"
          description="Pinned chats and chats running now are kept."
          htmlFor="ai-chat-auto-delete"
          control={
            <Select
              id="ai-chat-auto-delete"
              width="md"
              value={String(settings.chat_auto_delete_days ?? 0)}
              onChange={(e) => setSettings({ ...settings, chat_auto_delete_days: Number(e.target.value) })}
            >
              {AUTO_DELETE_CHOICES.map((choice) => (
                <option key={choice.days} value={String(choice.days)}>
                  {choice.label}
                </option>
              ))}
            </Select>
          }
        />
        <ChatScreenshotsSetting />
      </SettingsSection>

      <NotificationsSetting settings={settings} setSettings={setSettings} />

      <SettingsSection title="External agents" description="Programs outside Conduit, and terminal chats, that use its tools.">
        <SettingsRow
          title="Allow external agents"
          description="Any program running as you on this computer can use Conduit's tools."
          toggle={
            <Switch
              label="Allow external agents"
              checked={settings.allow_external_agents === true}
              onChange={(on) => setSettings({ ...settings, allow_external_agents: on })}
            />
          }
        />
        <SettingsRow
          title="Approval mode"
          description="Deleting or revealing still asks, in every mode."
          control={
            <Select
              aria-label="External agent approval mode"
              width="sm"
              value={settings.external_agent_mode ?? "ask_for_changes"}
              onChange={(e) => setSettings({ ...settings, external_agent_mode: e.target.value as ExternalAgentMode })}
            >
              {EXTERNAL_AGENT_MODES.map((mode) => (
                <option key={mode.value} value={mode.value}>
                  {mode.label}
                </option>
              ))}
            </Select>
          }
        >
          {settings.allow_external_agents !== true && (
            <p data-cv-external-agents-off="" className={HINT}>
              External agents are turned off, so this mode applies to terminal chats only.
            </p>
          )}
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="Terminal chats">
        <SettingsRow title="Starting folder" htmlFor="ai-working-directory">
          <div className="flex items-center gap-2">
            <TextInput
              id="ai-working-directory"
              value={settings.default_working_directory ?? ""}
              onChange={(e) => setSettings({ ...settings, default_working_directory: e.target.value || null })}
              placeholder="Your home folder"
            />
            <IconButton
              icon={FolderIcon}
              label="Choose a folder"
              onClick={async () => {
                const folder = await invoke<string | null>("dialog_select_folder");
                if (folder) {
                  setSettings({ ...settings, default_working_directory: folder });
                }
              }}
            />
          </div>
        </SettingsRow>

        <SettingsRow
          title="MCP setup"
          description="The commands that connect each terminal agent to Conduit's tools."
          control={
            <Button size="sm" onClick={() => setShowMcpSetup(true)}>
              Show setup commands
            </Button>
          }
        />

        <SettingsRow
          title="Agent terminal font size"
          htmlFor="ai-terminal-font-size"
          control={<span className={CAPTION}>{settings.cli_font_size}px</span>}
          wide
        >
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
        </SettingsRow>
      </SettingsSection>

      <AgentActivitySetting onClose={onClose} />

      {showMcpSetup && <McpSetupDialog onClose={() => setShowMcpSetup(false)} />}
    </div>
  );
}
