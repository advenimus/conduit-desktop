import type { TabProps } from "../SettingsHelpers";
import type { TerminalGlobalDefaults } from "../../../types/entry";
import { HARDCODED_TERMINAL_DEFAULTS } from "../../../types/entry";
import { Select, SettingsRow, Slider, Switch, TextInput } from "../../ui";
import { CAPTION, HINT, ROW_SELECT } from "../settings-styles";
import { RowActions } from "../SettingsSection";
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
    <div>
      <p className={`mb-1 ${HINT}`}>Defaults for every terminal session. SSH sessions use them too.</p>
      <SettingsRow
        title="Default shell"
        description="For new local terminals."
        toggle={
          <Select wrapperClassName={ROW_SELECT} value={settings.default_shell} onChange={(e) => setSettings({ ...settings, default_shell: e.target.value })}>
            <option value="default">System default</option>
            <option value="bash">Bash</option>
            <option value="zsh">Zsh</option>
            <option value="powershell">PowerShell</option>
          </Select>
        }
      />

      <TerminalFontField value={defaults.fontFamily} onChange={(fontFamily) => updateTerminal({ fontFamily })} />

      <SettingsRow
        title={<label htmlFor="terminal-font-size">Font size</label>}
        titleAside={
          <RowActions>
            <span className={CAPTION}>{defaults.fontSize}px</span>
          </RowActions>
        }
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

      <SettingsRow
        title={<label htmlFor="terminal-scrollback">Scrollback</label>}
        description="Lines kept in the history, from 100 to 100,000."
        titleAside={
          <RowActions>
            <span className="block w-28">
            <TextInput
              id="terminal-scrollback"
              type="number"
              min={100}
              max={100000}
              step={100}
              value={defaults.scrollback}
              onChange={(e) => {
                const val = parseInt(e.target.value);
                if (!isNaN(val)) {
                  updateTerminal({ scrollback: Math.max(100, Math.min(100000, val)) });
                }
              }}
            />
            </span>
          </RowActions>
        }
      />

      <SettingsRow
        title="Cursor blink"
        toggle={<Switch checked={defaults.cursorBlink} onChange={(cursorBlink) => updateTerminal({ cursorBlink })} />}
      />
    </div>
  );
}
