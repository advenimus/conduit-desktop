import { useEffect } from "react";
import IdleLockSetting from "../../sync/IdleLockSetting";
import { useTrustStore, type TrustedVault } from "../../../stores/trustStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useTeamStore } from "../../../stores/teamStore";
import { errorText } from "../../../lib/errorText";
import { formatDate } from "../../../lib/format";
import { toast } from "../../common/Toast";
import { Button, Card, SectionHeader } from "../../ui";
import { HINT } from "../settings-styles";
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
    void useTrustStore.getState().refresh().catch(() => undefined);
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
    <div>
      <SectionHeader title="Trusted vaults" />
      <p className={`mb-2 ${HINT}`}>
        Agents can use a trusted vault while it is open without asking you to unlock it. Trust ends after 30 days with no agent use. Trust a vault from its Security page.
      </p>
      {trusted.length === 0 ? (
        <Card>
          <p className="text-body text-ink-muted">No vault is trusted on this computer.</p>
        </Card>
      ) : (
        <Card data-cv-trusted-vaults="" className="divide-y divide-divider p-0">
          {trusted.map((record) => {
            const name = trustedVaultName(record, openVaults, teamVaults);
            return (
              <div key={record.vaultId} className="flex items-center justify-between gap-4 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-body font-semibold text-ink">{record.kind === "team" ? `${name} (team)` : name}</p>
                  <p className={`mt-0.5 ${HINT}`}>{usedText(record)}</p>
                </div>
                <Button size="sm" onClick={() => void stop(record, name)}>
                  Stop trusting
                </Button>
              </div>
            );
          })}
        </Card>
      )}
    </div>
  );
}

/** Settings > Vaults > All vaults: rules for every vault on this computer. */
export default function VaultsTab({ settings, setSettings }: TabProps) {
  return (
    <div className="space-y-6">
      <div>
        <SectionHeader title="Auto-lock" />
        <IdleLockSetting
          minutes={settings.vault_idle_lock_minutes}
          onChange={(minutes) => setSettings((prev) => ({ ...prev, vault_idle_lock_minutes: minutes }))}
        />
      </div>
      <TrustedVaults />
    </div>
  );
}
