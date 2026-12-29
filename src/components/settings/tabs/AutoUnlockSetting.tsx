import { useEffect, useState } from "react";
import { autoUnlockOnFor, savedPathsOf, useStartupVaultStore, type StartupStatus } from "../../../stores/startupVaultStore";
import type { SettingsVault } from "../vaults/settingsVault";
import { AUTO_UNLOCK_SHORT_WARNING, toastAutoUnlockOff, vaultName } from "../../../lib/startup-vault-copy";
import { errorText } from "../../../lib/errorText";
import AutoUnlockWarningDialog from "../../vault/AutoUnlockWarningDialog";
import { Button, Callout, SettingsRow, Switch } from "@conduit/design-system";
import { HINT } from "../settings-styles";

interface AutoUnlockSettingProps {
  /** The vault picked at the top of Settings > Vaults (it is in front while Settings shows it). */
  vault: SettingsVault;
}

function unusableText(status: StartupStatus): string {
  if (status.store.reason === "weak") {
    return "Automatic unlock needs a system keyring, such as GNOME Keyring or KWallet. Conduit can't find one, so it can't keep your password safe on this computer.";
  }
  if (status.store.reason === "no-key") {
    return `Conduit got no key from the ${status.store.storeName} at this start, so automatic unlock is off for now. Quit Conduit and open it again.`;
  }
  if (status.platform === "win32") return "Automatic unlock needs the system credential store, and it isn't available on this computer.";
  return "Automatic unlock needs the system keychain, and it isn't available on this computer.";
}

const TITLE = "Unlock automatically at startup";

/** Settings > Vaults > Security > Unlocking: automatic unlock (docs/AUTO_UNLOCK.md 2.5). */
export default function AutoUnlockSetting({ vault }: AutoUnlockSettingProps) {
  const status = useStartupVaultStore((s) => s.status);
  const personalId = vault.kind === "personal" ? vault.id : null;
  const vaultType = vault.kind;
  const currentVaultPath = vault.path;
  const [showWarning, setShowWarning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void useStartupVaultStore.getState().refresh();
  }, []);

  const turnOff = async (name: string, vaultPath: string) => {
    setBusy(true);
    setError(null);
    try {
      await useStartupVaultStore.getState().disable(vaultPath);
      toastAutoUnlockOff(name);
    } catch (err) {
      setError(errorText(err, "Couldn't turn off automatic unlock"));
    } finally {
      setBusy(false);
    }
  };

  if (status === null) return null;
  const path = currentVaultPath ?? "";
  const name = vaultName(path);
  const saved = savedPathsOf(status);

  const body = (() => {
    if (vaultType === "team") {
      return (
        <SettingsRow title={TITLE} description="Automatic unlock is for personal vaults; team vaults already open without a password on this computer.">
          {saved.map((p) => (
            <p key={p} className={HINT}>
              {vaultName(p)} unlocks automatically on this computer.{" "}
              <Button variant="link" size="sm" onClick={() => void turnOff(vaultName(p), p)} disabled={busy}>
                Turn off
              </Button>
            </p>
          ))}
        </SettingsRow>
      );
    }
    if (!status.store.usable) return <SettingsRow title={TITLE} description={unusableText(status)} />;
    const on = autoUnlockOnFor(status, personalId);
    return (
      <SettingsRow
        title={TITLE}
        wide
        description={on ? `${name} opens without the master password when Conduit starts.` : `Open ${name} without the master password when Conduit starts.`}
        toggle={<Switch checked={on} onChange={(next) => (next ? setShowWarning(true) : void turnOff(name, path))} disabled={busy} label={TITLE} />}
      >
        {(error || on) && (
          <div className="space-y-2">
            {error && <Callout tone="danger">{error}</Callout>}
            {on && <Callout tone="warning">{AUTO_UNLOCK_SHORT_WARNING}</Callout>}
            {on && <p className={HINT}>Your master password is kept in the {status.store.storeName} on this computer.</p>}
          </div>
        )}
      </SettingsRow>
    );
  })();

  return (
    <>
      {body}
      {showWarning && <AutoUnlockWarningDialog mode="settings" layer="stacked" onClose={() => setShowWarning(false)} />}
    </>
  );
}
