import type { RdpEntryConfig, RdpResolution, RdpGlobalDefaults } from "../../../types/entry";
import { RESOLUTION_OPTIONS, COLOR_DEPTH_OPTIONS, QUALITY_OPTIONS } from "../../../lib/sessionOptions";
import DefaultableSelect from "../DefaultableSelect";
import DefaultableCheckbox from "../DefaultableCheckbox";
import FormRows from "../FormRows";
import Field from "../Field";
import { SettingsRow, TextInput } from "@conduit/design-system";

interface DisplayTabProps {
  config: Partial<RdpEntryConfig>;
  onChange: (config: Partial<RdpEntryConfig>) => void;
  globalDefaults: RdpGlobalDefaults;
}

export default function DisplayTab({ config, onChange, globalDefaults }: DisplayTabProps) {
  const update = (partial: Partial<RdpEntryConfig>) => {
    onChange({ ...config, ...partial });
  };

  const effectiveResolution = config.resolution ?? globalDefaults.resolution;
  // A custom default has no size of its own here; the entry must pick Custom to enter one.
  const customFromDefault = effectiveResolution === "custom" && config.resolution !== "custom";

  return (
    <FormRows>
      <SettingsRow
        title="Resolution"
        htmlFor="entry-rdp-resolution"
        description={customFromDefault ? "Set Resolution to Custom to enter a size for this entry." : undefined}
        control={
          <DefaultableSelect<RdpResolution>
            id="entry-rdp-resolution"
            value={config.resolution}
            defaultLabel={RESOLUTION_OPTIONS.find((o) => o.value === globalDefaults.resolution)?.label ?? "Match window"}
            options={RESOLUTION_OPTIONS}
            onChange={(v) => update({ resolution: v })}
          />
        }
      >
        {config.resolution === "custom" && (
          <div className="flex gap-3">
            <Field label="Width" className="min-w-0 flex-1">
              <TextInput
                type="number"
                value={config.customWidth ?? 1920}
                onChange={(e) => update({ customWidth: parseInt(e.target.value) || 1920 })}
                min={800}
                max={7680}
              />
            </Field>
            <Field label="Height" className="min-w-0 flex-1">
              <TextInput
                type="number"
                value={config.customHeight ?? 1080}
                onChange={(e) => update({ customHeight: parseInt(e.target.value) || 1080 })}
                min={600}
                max={4320}
              />
            </Field>
          </div>
        )}
      </SettingsRow>

      <SettingsRow
        title="Color depth"
        htmlFor="entry-rdp-color-depth"
        control={
          <DefaultableSelect<number>
            id="entry-rdp-color-depth"
            value={config.colorDepth}
            defaultLabel={COLOR_DEPTH_OPTIONS.find((o) => o.value === globalDefaults.colorDepth)?.label ?? "32-bit"}
            options={COLOR_DEPTH_OPTIONS}
            onChange={(v) => update({ colorDepth: v as 32 | 24 | 16 | 15 })}
          />
        }
      />

      <SettingsRow
        title="Quality"
        htmlFor="entry-rdp-quality"
        control={
          <DefaultableSelect<string>
            id="entry-rdp-quality"
            value={config.quality}
            defaultLabel={QUALITY_OPTIONS.find((o) => o.value === globalDefaults.quality)?.label ?? "Good"}
            options={QUALITY_OPTIONS}
            onChange={(v) => update({ quality: v as "best" | "good" | "low" })}
          />
        }
      />

      <DefaultableCheckbox
        value={config.enableHighDpi}
        defaultValue={globalDefaults.enableHighDpi}
        label="High DPI (Retina)"
        onChange={(v) => update({ enableHighDpi: v })}
      />
    </FormRows>
  );
}
