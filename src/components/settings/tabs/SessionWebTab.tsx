import type { TabProps } from "../SettingsHelpers";
import type { WebGlobalDefaults, WebEngineType } from "../../../types/entry";
import { HARDCODED_WEB_DEFAULTS } from "../../../types/entry";
import { WEB_ENGINE_OPTIONS } from "../../../lib/sessionOptions";
import { Select, SettingsRow, Switch } from "../../ui";
import { HINT } from "../settings-styles";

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
    <div>
      <p className={`mb-1 ${HINT}`}>Defaults for web sessions, which an entry can override.</p>
      <SettingsRow
        title="Autofill"
        description="Shows a button in web sessions that fills login forms from the entry."
        toggle={<Switch checked={defaults.autofillEnabled} onChange={(autofillEnabled) => update({ autofillEnabled })} />}
      />
      <SettingsRow
        title="Ignore certificate errors"
        description={<span className="text-warning">Only for sites you trust, like a lab router: anyone on your network could read what you type.</span>}
        toggle={<Switch checked={defaults.ignoreCertErrors} onChange={(ignoreCertErrors) => update({ ignoreCertErrors })} />}
      />
      {isWindows && (
        <SettingsRow
          title="Browser engine"
          description="Edge signs in with your Windows account for Microsoft 365 and domain sites."
          htmlFor="web-browser-engine"
          control={
            <Select id="web-browser-engine" width="md" value={defaults.engine} onChange={(e) => update({ engine: e.target.value as WebEngineType })}>
              {WEB_ENGINE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </Select>
          }
        />
      )}
    </div>
  );
}
