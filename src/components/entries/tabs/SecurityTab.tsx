import type { EntryType, RdpEntryConfig, WebEntryConfig, WebEngineType, RdpGlobalDefaults, WebGlobalDefaults } from "../../../types/entry";
import { WEB_ENGINE_OPTIONS } from "../../../lib/sessionOptions";
import DefaultableCheckbox from "../DefaultableCheckbox";
import FormRows from "../FormRows";
import DefaultableSelect from "../DefaultableSelect";
import { InlineNote, SettingsRow, TextInput } from "@conduit/design-system";

const IPV4 = /^\d+\.\d+\.\d+\.\d+$/;

interface SecurityTabProps {
  entryType: EntryType;
  rdpConfig: Partial<RdpEntryConfig>;
  onRdpConfigChange: (config: Partial<RdpEntryConfig>) => void;
  webConfig: Partial<WebEntryConfig>;
  onWebConfigChange: (config: Partial<WebEntryConfig>) => void;
  host: string;
  rdpGlobalDefaults: RdpGlobalDefaults;
  webGlobalDefaults: WebGlobalDefaults;
}

export default function SecurityTab({
  entryType,
  rdpConfig,
  onRdpConfigChange,
  webConfig,
  onWebConfigChange,
  host,
  rdpGlobalDefaults,
  webGlobalDefaults,
}: SecurityTabProps) {
  if (entryType === "rdp") {
    const update = (partial: Partial<RdpEntryConfig>) => {
      onRdpConfigChange({ ...rdpConfig, ...partial });
    };

    const nlaOn = rdpConfig.enableNla ?? rdpGlobalDefaults.enableNla;
    const slowIpSignIn = nlaOn && IPV4.test(host) && !rdpConfig.hostname;

    return (
      <FormRows>
        <DefaultableCheckbox
          value={rdpConfig.enableNla}
          defaultValue={rdpGlobalDefaults.enableNla}
          label="Network Level Authentication"
          description="Signs you in before the desktop opens."
          onChange={(v) => update({ enableNla: v })}
        />

        {/* Per-entry only, so no "Default" option. */}
        <SettingsRow
          title="Hostname"
          htmlFor="entry-rdp-hostname"
          description="Connects by this name instead of the IP"
          control={
            <div className="w-60">
              <TextInput
                id="entry-rdp-hostname"
                value={rdpConfig.hostname || ""}
                onChange={(e) => update({ hostname: e.target.value })}
                placeholder="Optional"
              />
            </div>
          }
        >
          {slowIpSignIn && (
            <InlineNote data-cv-rdp-ip-nla-note="" icon="alertTriangle" tone="warning" size="sm">
              Signing in by IP can take 6 seconds. Add a hostname to skip the wait.
            </InlineNote>
          )}
        </SettingsRow>
      </FormRows>
    );
  }

  if (entryType === "web") {
    const isWindows = navigator.userAgent.includes("Windows");
    return (
      <FormRows>
        <DefaultableCheckbox
          value={webConfig.ignoreCertErrors}
          defaultValue={webGlobalDefaults.ignoreCertErrors}
          label="Ignore certificate errors"
          description="Trusts self-signed or expired certificates; use it only for internal services."
          onChange={(v) => onWebConfigChange({ ...webConfig, ignoreCertErrors: v })}
        />

        {isWindows && (
          <SettingsRow
            title="Browser engine"
            htmlFor="entry-web-engine"
            description="Edge signs you in to Microsoft 365 and your domain with your Windows account."
            control={
              <DefaultableSelect<string>
                id="entry-web-engine"
                titled
                value={webConfig.engine}
                defaultLabel={WEB_ENGINE_OPTIONS.find((o) => o.value === webGlobalDefaults.engine)?.label ?? "Auto"}
                options={WEB_ENGINE_OPTIONS}
                onChange={(v) => onWebConfigChange({ ...webConfig, engine: v as WebEngineType })}
              />
            }
          />
        )}
      </FormRows>
    );
  }

  return null;
}
