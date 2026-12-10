import type { TabProps } from "../SettingsHelpers";
import type { WebGlobalDefaults, WebEngineType } from "../../../types/entry";
import { HARDCODED_WEB_DEFAULTS } from "../../../types/entry";
import { WEB_ENGINE_OPTIONS } from "../../../lib/sessionOptions";
import { FormField, SectionHeader, Select, SettingsRow, Switch } from "../../ui";

export default function SessionWebTab({ settings, setSettings }: TabProps) {
  const isWindows = navigator.userAgent.includes("Windows");
  const defaults = settings.session_defaults_web ?? { ...HARDCODED_WEB_DEFAULTS };

  const update = (partial: Partial<WebGlobalDefaults>) => {
    const next = { ...defaults, ...partial };
    setSettings({
      ...settings,
      session_defaults_web: next,
      // Keep legacy field in sync for one release
      default_web_engine: partial.engine ?? settings.default_web_engine,
    });
  };

  return (
    <div className="space-y-4">
      <SectionHeader title="Web" description="Defaults for all web sessions. Individual entries can override these." />

      <div>
        <SettingsRow
          title="Enable autofill"
          description="Show an autofill button in web sessions to fill login forms with entry credentials."
          toggle={<Switch checked={defaults.autofillEnabled} onChange={(autofillEnabled) => update({ autofillEnabled })} />}
        />
        <SettingsRow
          title="Ignore certificate errors"
          description={
            <span className="text-warning">
              Only for sites you trust, like a lab router. Anyone on your network could read what you type.
            </span>
          }
          toggle={<Switch checked={defaults.ignoreCertErrors} onChange={(ignoreCertErrors) => update({ ignoreCertErrors })} />}
        />
      </div>

      {/* Browser Engine: Windows only */}
      {isWindows && (
        <FormField
          label="Browser Engine"
          description="Edge engine enables Windows integrated authentication for Microsoft 365 and domain SSO. Individual connections can override this in their Security settings."
        >
          <Select value={defaults.engine} onChange={(e) => update({ engine: e.target.value as WebEngineType })}>
            {WEB_ENGINE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </Select>
        </FormField>
      )}
    </div>
  );
}
