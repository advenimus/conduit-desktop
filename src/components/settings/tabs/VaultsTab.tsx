import { useEffect } from "react";
import { idleLockOptions, normalizeIdleMinutes } from "../../../lib/idleLock";
import { useTrustStore, type TrustedVault } from "../../../stores/trustStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useTeamStore } from "../../../stores/teamStore";
import { errorText } from "../../../lib/errorText";
import { formatDate } from "../../../lib/format";
import { titleWhenCut } from "../../../lib/cutTitle";
import { toast } from "../../common/Toast";
import { Button, Select, SettingsRow } from "@conduit/design-system";
import { SettingsEmpty, SettingsSection } from "../SettingsSection";
import { trustedVaultName } from "../../vault/trustEnded";
import type { TabProps } from "../SettingsHelpers";

function usedText(record: TrustedVault): string {
  const granted = `Trusted ${formatDate(record.grantedAt)}`;
  return record.usedAt === null ? `${granted}. No agent has used it yet.` : `${granted}. Last used by an agent ${formatDate(record.usedAt)}.`;
}

function TrustedVaults() {
  const trusted = useTrustStore((s) => s.trusted);
  const openVaults = useVaultStore((s) => s.openVaults);
  const teamVaults = useTeamStore((s) => s.teamVaults);

  useEffect(() => {
    void useTrustStore.getState().refresh().catch((err) => console.warn("[trust] could not read the trusted vaults", err));
  }, []);

  const stop = async (record: TrustedVault, name: string) => {
    try {
      await useTrustStore.getState().remove(record.vaultId);
      toast.success(`${name} is no longer trusted`, "Agents must ask you to unlock it again.");
    } catch (err) {
      toast.error(`Could not stop trusting ${name}`, errorText(err, "Try again."));
    }
  };

  return (
    <SettingsSection title="Trusted vaults" description="Agents use these without asking you to unlock them. Trust a vault from its Security page.">
      {trusted.length === 0 ? (
        <SettingsEmpty title="No vault is trusted on this computer" />
      ) : (
        <div data-cv-trusted-vaults="">
          {trusted.map((record) => {
            const name = trustedVaultName(record, openVaults, teamVaults);
            return (
              <SettingsRow
                key={record.vaultId}
                data-cv-trusted-vault={record.vaultId}
                title={
                  <span className="block truncate" onPointerEnter={titleWhenCut}>
                    {record.kind === "team" ? `${name} (team)` : name}
                  </span>
                }
                description={<span className="tabular-nums">{usedText(record)}</span>}
                control={
                  <Button size="sm" onClick={() => void stop(record, name)}>
                    Stop trusting
                  </Button>
                }
              />
            );
          })}
        </div>
      )}
    </SettingsSection>
  );
}

/** Settings > Vaults > All vaults: rules for every vault on this computer. */
export default function VaultsTab({ settings, setSettings }: TabProps) {
  const minutes = normalizeIdleMinutes(settings.vault_idle_lock_minutes);
  return (
    <div className="space-y-6">
      <SettingsSection title="Auto-lock" description="Trusted vaults stay unlocked.">
        <SettingsRow
          title="Lock vaults when idle"
          description="Or when the screen locks. Connections close."
          control={
            <Select
              aria-label="Lock vaults when idle"
              width="md"
              value={minutes}
              onChange={(e) => setSettings((prev) => ({ ...prev, vault_idle_lock_minutes: Number(e.target.value) }))}
            >
              {idleLockOptions(minutes).map((o) => (
                <option key={o.minutes} value={o.minutes}>
                  {o.label}
                </option>
              ))}
            </Select>
          }
        />
      </SettingsSection>
      <TrustedVaults />
    </div>
  );
}
