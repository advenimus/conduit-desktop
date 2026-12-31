import type { ReactElement } from "react";
import type { TabProps } from "../SettingsHelpers";
import type { Settings } from "../SettingsHelpers";
import type { RdpGlobalDefaults, RdpGlobalResolution } from "../../../types/entry";
import { GLOBAL_RESOLUTION_OPTIONS, COLOR_DEPTH_OPTIONS, QUALITY_OPTIONS, SOUND_OPTIONS } from "../../../lib/sessionOptions";
import { HARDCODED_RDP_DEFAULTS } from "../../../types/entry";
import { Select, SettingsRow, Switch } from "@conduit/design-system";
import PercentSlider from "../PercentSlider";
import { SettingsSheet } from "../SettingsSection";
import { CAPTION } from "../settings-styles";

interface SessionRdpTabProps extends TabProps {
  onApplyDisplayScale?: (updatedSettings: Settings) => void;
}

export default function SessionRdpTab({ settings, setSettings, onApplyDisplayScale }: SessionRdpTabProps) {
  const defaults = settings.session_defaults_rdp ?? { ...HARDCODED_RDP_DEFAULTS };
  const scalePercent = Math.round((defaults.displayScale ?? 1.0) * 100);

  const update = (partial: Partial<RdpGlobalDefaults>) => {
    setSettings({
      ...settings,
      session_defaults_rdp: { ...defaults, ...partial },
    });
  };

  /** The settings with this scale go along: the page itself may not have drawn them yet. */
  const applyScale = (percent: number) =>
    onApplyDisplayScale?.({ ...settings, session_defaults_rdp: { ...defaults, displayScale: percent / 100 } });

  const selectRow = (title: string, id: string, control: ReactElement) => <SettingsRow title={title} htmlFor={id} control={control} />;

  return (
    <SettingsSheet>
      {selectRow(
        "Resolution",
        "rdp-resolution",
        <Select id="rdp-resolution" width="md" value={defaults.resolution} onChange={(e) => update({ resolution: e.target.value as RdpGlobalResolution })}>
          {GLOBAL_RESOLUTION_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </Select>,
      )}

      <SettingsRow
        title="Display scale"
        description="Higher makes things look larger; open sessions reconnect when it changes."
        htmlFor="rdp-display-scale"
        control={<span className={CAPTION}>{scalePercent}%</span>}
        wide
      >
        <PercentSlider
          id="rdp-display-scale"
          min={50}
          max={200}
          value={scalePercent}
          onChange={(percent) => update({ displayScale: percent / 100 })}
          onCommit={applyScale}
        />
      </SettingsRow>

      {selectRow(
        "Color depth",
        "rdp-color-depth",
        <Select id="rdp-color-depth" width="md" value={defaults.colorDepth} onChange={(e) => update({ colorDepth: parseInt(e.target.value) as 32 | 24 | 16 | 15 })}>
          {COLOR_DEPTH_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </Select>,
      )}

      {selectRow(
        "Quality",
        "rdp-quality",
        <Select id="rdp-quality" width="md" value={defaults.quality} onChange={(e) => update({ quality: e.target.value as "best" | "good" | "low" })}>
          {QUALITY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </Select>,
      )}

      {selectRow(
        "Sound",
        "rdp-sound",
        <Select id="rdp-sound" width="md" value={defaults.sound} onChange={(e) => update({ sound: e.target.value as "local" | "remote" | "none" })}>
          {SOUND_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </Select>,
      )}

      <SettingsRow
        title="High DPI (Retina)"
        toggle={<Switch checked={defaults.enableHighDpi} onChange={(enableHighDpi) => update({ enableHighDpi })} />}
      />
      <SettingsRow
        title="Clipboard sharing"
        toggle={<Switch checked={defaults.clipboard} onChange={(clipboard) => update({ clipboard })} />}
      />
      <SettingsRow
        title="Network Level Authentication"
        description="Signs you in before the desktop opens."
        toggle={<Switch checked={defaults.enableNla} onChange={(enableNla) => update({ enableNla })} />}
      />
    </SettingsSheet>
  );
}
