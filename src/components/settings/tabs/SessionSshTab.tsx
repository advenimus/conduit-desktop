import type { TabProps } from "../SettingsHelpers";
import type { SshGlobalDefaults, SshAuthMethod } from "../../../types/entry";
import { HARDCODED_SSH_DEFAULTS } from "../../../types/entry";
import { SegmentedControl, SettingsRow, type SegmentOption } from "../../ui";
import { HINT } from "../settings-styles";
import { RowActions } from "../SettingsSection";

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
    <div>
      <p className={`mb-1 ${HINT}`}>Defaults for SSH connections. Entries and credentials can override them.</p>
      <SettingsRow
        title={<span id="ssh-auth-method-label">Sign in with</span>}
        description="For a credential that has both an SSH key and a password."
        titleAside={
          <RowActions>
            <SegmentedControl
              aria-labelledby="ssh-auth-method-label"
              options={AUTH_METHOD_OPTIONS}
              value={defaults.authMethodWhenKeyPresent}
              onChange={(authMethodWhenKeyPresent) => updateSsh({ authMethodWhenKeyPresent })}
            />
          </RowActions>
        }
      />
    </div>
  );
}
