import { useCallback, useEffect, useState, type ReactNode } from "react";
import { invoke } from "../../../lib/electron";
import { useVaultStore } from "../../../stores/vaultStore";
import { trustRecordOf, useTrustStore } from "../../../stores/trustStore";
import { FingerprintIcon } from "../../../lib/icons";
import { Button, Callout, Card, IconSlot, SectionHeader, Switch, type IconSource } from "../../ui";
import AutoUnlockSetting from "./AutoUnlockSetting";
import { HINT } from "../settings-styles";
import EncryptNotesSetting from "./EncryptNotesSetting";
import { errorText } from "../../../lib/errorText";
import { quickUnlockCopy } from "../../../lib/biometric-copy";
import { toast } from "../../common/Toast";
import type { SettingsVault } from "../vaults/settingsVault";

/** Quick Unlock of one personal vault: read and changed by its file and id, never by the vault in front. */
function useVaultBiometric(vault: SettingsVault) {
  const [available, setAvailable] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const read = useCallback(async () => {
    try {
      const can = await invoke<boolean>("biometric_available");
      setAvailable(can);
      setEnabled(can && vault.path !== null ? await invoke<boolean>("biometric_enabled", { vaultPath: vault.path }) : false);
    } catch {
      setAvailable(false);
      setEnabled(false);
    }
  }, [vault.path]);
  useEffect(() => {
    void read();
  }, [read]);
  const set = async (on: boolean) => {
    if (on) await invoke("biometric_enable", { vaultId: vault.id });
    else await invoke("biometric_disable", { vaultPath: vault.path });
    await read();
    // The unlock screens read the front vault's switch from the store.
    void useVaultStore.getState().checkBiometric();
  };
  return { available, enabled, set };
}

function QuickUnlock({ vault }: { vault: SettingsVault }) {
  const copy = quickUnlockCopy();
  const { available, enabled, set } = useVaultBiometric(vault);
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!copy) return null;

  const toggle = async () => {
    setToggling(true);
    setError(null);
    try {
      await set(!enabled);
    } catch (err) {
      setError(errorText(err, "Failed to update biometric setting"));
    } finally {
      setToggling(false);
    }
  };

  const body = (() => {
    if (vault.kind === "team") {
      return <NoticeCard><p className="text-body text-ink-muted">Quick Unlock is for personal vaults. Team vaults open without a master password on this computer.</p></NoticeCard>;
    }
    if (!available) {
      return (
        <NoticeCard>
          <div>
            <p className="text-body text-ink-muted">{copy.unavailable}</p>
            <p className={`mt-1 ${HINT}`}>{copy.unavailableHint}</p>
          </div>
        </NoticeCard>
      );
    }
    if (!vault.unlocked) return <NoticeCard><p className="text-body text-ink-muted">Unlock {vault.name} to change Quick Unlock.</p></NoticeCard>;
    return (
      <div className="space-y-3">
        <Card className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <FingerprintIcon size={20} className={`shrink-0 ${enabled ? "text-(--c-accent)" : "text-ink-faint"}`} />
            <div className="min-w-0">
              <p className="text-body font-semibold text-ink">Quick Unlock</p>
              <p className={`mt-0.5 ${HINT}`}>{enabled ? copy.enabledHint : copy.disabledHint}</p>
            </div>
          </div>
          <Switch checked={enabled} onChange={() => void toggle()} disabled={toggling} label="Quick Unlock" />
        </Card>
        {error && <Callout tone="danger">{error}</Callout>}
        <p className={HINT}>{copy.storageNote}</p>
      </div>
    );
  })();

  return (
    <div>
      <SectionHeader title="Quick Unlock" />
      {body}
    </div>
  );
}

/** Whether agents may use this vault without asking the user to unlock it. */
function AgentTrust({ vault }: { vault: SettingsVault }) {
  const trusted = useTrustStore((s) => s.trusted);
  const teamAllowed = useTrustStore((s) => s.teamAllowed.includes(vault.id));
  const record = trustRecordOf(trusted, { vaultId: vault.id, path: vault.path, teamVaultId: vault.kind === "team" ? vault.id : null });
  const canTrust = vault.unlocked && (vault.kind === "personal" || teamAllowed);

  const stop = async () => {
    try {
      await useTrustStore.getState().remove(vault.id);
      toast.success(`${vault.name} is no longer trusted`, "Agents must ask you to unlock it again.");
    } catch (err) {
      toast.error(`Could not stop trusting ${vault.name}`, errorText(err, "Try again."));
    }
  };

  return (
    <div>
      <SectionHeader title="Agents" />
      <Card className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-body font-semibold text-ink">{record ? "Trusted" : "Agents ask first"}</p>
          <p className={`mt-0.5 ${HINT}`}>
            {record
              ? `Agents can use ${vault.name} while it is open, without asking you to unlock it. Trust ends after 30 days with no agent use.`
              : vault.kind === "team" && !teamAllowed
                ? "A team admin has not allowed agents to be trusted with this vault."
                : `Agents ask you to unlock ${vault.name} before they use it.`}
          </p>
        </div>
        {record ? (
          <Button size="sm" onClick={() => void stop()}>
            Stop trusting
          </Button>
        ) : (
          <Button size="sm" disabled={!canTrust} onClick={() => useTrustStore.getState().ask({ vaultId: vault.id, name: vault.name, kind: vault.kind })}>
            Trust...
          </Button>
        )}
      </Card>
    </div>
  );
}

/** Settings > Vaults > Security: what protects the vault picked at the top. */
export default function SecurityTab({ vault }: { vault: SettingsVault | null }) {
  if (vault === null) return null;
  return (
    <div className="space-y-6">
      <QuickUnlock vault={vault} />
      <AutoUnlockSetting vault={vault} notice={(children) => <NoticeCard icon="lockOpen">{children}</NoticeCard>} />
      <AgentTrust vault={vault} />
      {vault.unlocked && <EncryptNotesSetting vault={vault} />}
    </div>
  );
}

function NoticeCard({ children, icon = FingerprintIcon }: { children: ReactNode; icon?: IconSource }) {
  return (
    <Card className="flex items-start gap-3">
      <IconSlot icon={icon} size={20} className="mt-0.5 shrink-0 text-ink-faint" />
      {children}
    </Card>
  );
}
