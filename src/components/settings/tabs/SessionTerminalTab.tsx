import { useState } from "react";
import type { TabProps } from "../SettingsHelpers";
import type { TerminalGlobalDefaults } from "../../../types/entry";
import { HARDCODED_TERMINAL_DEFAULTS } from "../../../types/entry";
import { Select, SettingsRow, Slider, Switch, TextInput } from "@conduit/design-system";
import { SettingsSheet } from "../SettingsSection";
import { CAPTION } from "../settings-styles";
import TerminalFontField from "./TerminalFontField";

export default function SessionTerminalTab({ settings, setSettings }: TabProps) {
  const defaults: TerminalGlobalDefaults = { ...HARDCODED_TERMINAL_DEFAULTS, ...settings.session_defaults_terminal };

  const updateTerminal = (partial: Partial<TerminalGlobalDefaults>) => {
    setSettings({
      ...settings,
      session_defaults_terminal: { ...defaults, ...partial },
    });
  };

  return (
    <SettingsSheet>
      <SettingsRow
        title="Default shell"
        description="For new local terminals."
        htmlFor="terminal-default-shell"
        control={
          <Select id="terminal-default-shell" width="md" value={settings.default_shell} onChange={(e) => setSettings({ ...settings, default_shell: e.target.value })}>
            <option value="default">System default</option>
            <option value="bash">Bash</option>
            <option value="zsh">Zsh</option>
            <option value="powershell">PowerShell</option>
          </Select>
        }
      />

      <TerminalFontField value={defaults.fontFamily} onChange={(fontFamily) => updateTerminal({ fontFamily })} />

      <SettingsRow
        title="Font size"
        htmlFor="terminal-font-size"
        control={<span className={CAPTION}>{defaults.fontSize}px</span>}
        wide
      >
        <Slider
          id="terminal-font-size"
          min={8}
          max={32}
          step={1}
          value={defaults.fontSize}
          onChange={(e) => updateTerminal({ fontSize: parseInt(e.target.value) })}
          marks={["8px", "", "32px"]}
        />
      </SettingsRow>

      <ScrollbackRow value={defaults.scrollback} onChange={(scrollback) => updateTerminal({ scrollback })} />

      <SettingsRow
        title="Cursor blink"
        toggle={<Switch checked={defaults.cursorBlink} onChange={(cursorBlink) => updateTerminal({ cursorBlink })} />}
      />
    </SettingsSheet>
  );
}

const LEAST = 100;
const MOST = 100000;

const clamp = (lines: number): number => Math.max(LEAST, Math.min(MOST, lines));

/**
 * The number of lines a terminal keeps. What is typed stays as typed until the field is left: held to
 * the range at every key, the first digit of a new number would turn into 100 and the rest would follow it.
 */
function ScrollbackRow({ value, onChange }: { value: number; onChange: (lines: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);

  const type = (text: string) => {
    setTyped(text);
    const lines = parseInt(text, 10);
    if (lines >= LEAST && lines <= MOST) onChange(lines);
  };

  const leave = () => {
    const lines = parseInt(typed ?? "", 10);
    if (!Number.isNaN(lines)) onChange(clamp(lines));
    setTyped(null);
  };

  return (
    <SettingsRow
      title="Scrollback"
      description="Lines kept in the history, from 100 to 100,000."
      htmlFor="terminal-scrollback"
      control={
        <span className="flex items-center gap-2">
          <span className="block w-28">
            <TextInput
              id="terminal-scrollback"
              type="number"
              min={LEAST}
              max={MOST}
              step={100}
              value={typed ?? value}
              onChange={(e) => type(e.target.value)}
              onBlur={leave}
            />
          </span>
          <span className={CAPTION}>lines</span>
        </span>
      }
    />
  );
}
