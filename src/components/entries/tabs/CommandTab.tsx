import type { CommandEntryConfig } from "../../../types/entry";
import Field from "../Field";
import { Callout, Checkbox, Radio, RadioGroup, Select, TextInput } from "@conduit/design-system";

interface CommandTabProps {
  config: CommandEntryConfig;
  onChange: (config: CommandEntryConfig) => void;
}

const SHELL_OPTIONS = [
  { value: "", label: "Default" },
  { value: "bash", label: "bash" },
  { value: "zsh", label: "zsh" },
  { value: "sh", label: "sh" },
  ...(navigator.platform.startsWith("Win")
    ? [
        { value: "pwsh", label: "PowerShell" },
        { value: "cmd", label: "cmd" },
      ]
    : []),
];

export default function CommandTab({ config, onChange }: CommandTabProps) {
  const update = (partial: Partial<CommandEntryConfig>) => {
    onChange({ ...config, ...partial });
  };

  const isWayland =
    !navigator.platform.startsWith("Win") &&
    !navigator.platform.startsWith("Mac");

  return (
    <div className="space-y-4">
      <Field label="Command" required>
        <TextInput
          value={config.command}
          onChange={(e) => update({ command: e.target.value })}
          placeholder="/usr/bin/code, whoami, etc."
          mono
        />
      </Field>

      <Field label="Arguments">
        <TextInput
          value={config.args ?? ""}
          onChange={(e) => update({ args: e.target.value })}
          placeholder="--new-window /path/to/project"
          mono
        />
      </Field>

      <Field label="Working directory">
        <TextInput
          value={config.workingDir ?? ""}
          onChange={(e) => update({ workingDir: e.target.value })}
          placeholder="Leave empty for home directory"
          mono
        />
      </Field>

      <Field label="Shell" description="Shell used to wrap the command. Default uses the system shell.">
        <Select value={config.shell ?? ""} onChange={(e) => update({ shell: e.target.value })}>
          {SHELL_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </Select>
      </Field>

      <Field label="Run as" group>
        <RadioGroup
          name="runAsMode"
          value={config.runAsMode}
          onChange={(runAsMode) => update({ runAsMode })}
        >
          <div className="flex flex-col items-start">
            <Radio value="credential">Credential user</Radio>
            <p className="ml-6 text-meta text-ink-muted">
              Uses the credential from the Credentials tab to run as that user
            </p>
          </div>
          <div className="flex flex-col items-start">
            <Radio value="current">Current user</Radio>
            <p className="ml-6 text-meta text-ink-muted">
              No credential needed. Runs as the logged-in user.
            </p>
          </div>
        </RadioGroup>
      </Field>

      <div className="space-y-2">
        <Checkbox checked={config.guiApp ?? false} onChange={(guiApp) => update({ guiApp })}>
          GUI app
        </Checkbox>
        {config.guiApp && (
          <Callout tone="warning" size="sm">
            {navigator.platform.startsWith("Mac") ? (
              <span>Target user must have an active login session (Fast User Switching).</span>
            ) : navigator.platform.startsWith("Win") ? (
              <span>Windows handles GUI app permissions automatically.</span>
            ) : isWayland ? (
              <span>Cross-user GUI launch is not supported on Wayland.</span>
            ) : (
              <span>Requires display access for the target user (xhost will be configured automatically).</span>
            )}
          </Callout>
        )}
      </div>

      <Field label="Timeout (seconds)" description="0 means no timeout: it runs until it exits or you stop it.">
        <TextInput
          type="number"
          value={config.timeout ?? 0}
          onChange={(e) => update({ timeout: parseInt(e.target.value, 10) || 0 })}
          min={0}
          className="max-w-32"
        />
      </Field>
    </div>
  );
}
