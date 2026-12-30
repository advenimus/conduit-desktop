import type { TabProps } from "../SettingsHelpers";
import type { SshGlobalDefaults, SshAuthMethod } from "../../../types/entry";
import { HARDCODED_SSH_DEFAULTS } from "../../../types/entry";
import { SegmentedControl, SettingsRow, type SegmentOption } from "@conduit/design-system";
import { SettingsSheet } from "../SettingsSection";

const AUTH_METHOD_OPTIONS: ReadonlyArray<SegmentOption<SshAuthMethod>> = [
  { value: "key", label: "SSH key" },
  { value: "password", label: "Password" },
];

export default function SessionSshTab({ settings, setSettings }: TabProps) {
  const defaults = settings.session_defaults_ssh ?? { ...HARDCODED_SSH_DEFAULTS };

  const updateSsh = (partial: Partial<SshGlobalDefaults>) => {
    setSettings({
      ...settings,
      session_defaults_ssh: { ...defaults, ...partial },
    });
  };

  return (
    <SettingsSheet>
      <SettingsRow
        title={<span id="ssh-auth-method-label">Sign in with</span>}
        description="For a credential that has both an SSH key and a password."
        control={
          <SegmentedControl
            aria-labelledby="ssh-auth-method-label"
            options={AUTH_METHOD_OPTIONS}
            value={defaults.authMethodWhenKeyPresent}
            onChange={(authMethodWhenKeyPresent) => updateSsh({ authMethodWhenKeyPresent })}
          />
        }
      />
    </SettingsSheet>
  );
}
