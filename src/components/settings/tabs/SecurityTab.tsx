import { useCallback, useEffect, useState } from "react";
import { invoke } from "../../../lib/electron";
import { useVaultStore } from "../../../stores/vaultStore";
import { trustRecordOf, useTrustStore } from "../../../stores/trustStore";
import { Button, Callout, SettingsRow, Switch } from "../../ui";
import AutoUnlockSetting from "./AutoUnlockSetting";
import EncryptNotesSetting from "./EncryptNotesSetting";
import { errorText } from "../../../lib/errorText";
import { quickUnlockCopy } from "../../../lib/biometric-copy";
import { toast } from "../../common/Toast";
import { RowActions, SettingsSection } from "../SettingsSection";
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

  const reason = (() => {
    if (vault.kind === "team") return "Quick Unlock is for personal vaults; team vaults open without a master password on this computer.";
    if (!available) {
      return (
        <>
          <span>{copy.unavailable}</span> <span>{copy.unavailableHint}</span>
        </>
      );
    }
    if (!vault.unlocked) return `Unlock ${vault.name} to change Quick Unlock.`;
    return null;
  })();

  if (reason !== null) return <SettingsRow title="Quick Unlock" description={reason} />;
  return (
    <SettingsRow
      title="Quick Unlock"
      description={enabled ? copy.enabledHint : copy.disabledHint}
      toggle={<Switch checked={enabled} onChange={() => void toggle()} disabled={toggling} label="Quick Unlock" />}
    >
      {error && <Callout tone="danger">{error}</Callout>}
    </SettingsRow>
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
    <SettingsRow
      title={record ? "Trusted" : "Agents ask first"}
      description={
        record
          ? `Agents can use ${vault.name} while it is open without asking, until 30 days pass with no agent use.`
          : vault.kind === "team" && !teamAllowed
            ? "A team admin has not allowed agents to be trusted with this vault."
            : `Agents ask you to unlock ${vault.name} before they use it.`
      }
      titleAside={
        <RowActions>
          {record ? (
            <Button size="sm" onClick={() => void stop()}>
              Stop trusting
            </Button>
          ) : (
            <Button size="sm" disabled={!canTrust} onClick={() => useTrustStore.getState().ask({ vaultId: vault.id, name: vault.name, kind: vault.kind })}>
              Trust...
            </Button>
          )}
        </RowActions>
      }
    />
  );
}

/** Settings > Vaults > Security: what protects the vault picked at the top. */
export default function SecurityTab({ vault }: { vault: SettingsVault | null }) {
  if (vault === null) return null;
  return (
    <div className="space-y-6">
      <SettingsSection title="Unlocking">
        <QuickUnlock vault={vault} />
        <AutoUnlockSetting vault={vault} />
      </SettingsSection>
      <SettingsSection title="Agents">
        <AgentTrust vault={vault} />
      </SettingsSection>
      {vault.unlocked && <EncryptNotesSetting vault={vault} />}
    </div>
  );
}
