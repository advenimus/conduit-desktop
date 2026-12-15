import { useEffect, useState, type ReactNode } from "react";
import { autoUnlockOnFor, savedPathsOf, useStartupVaultStore, type StartupStatus } from "../../../stores/startupVaultStore";
import type { SettingsVault } from "../vaults/settingsVault";
import { AUTO_UNLOCK_SHORT_WARNING, toastAutoUnlockOff, vaultName } from "../../../lib/startup-vault-copy";
import { errorText } from "../../../lib/errorText";
import AutoUnlockWarningDialog from "../../vault/AutoUnlockWarningDialog";
import { Button, Callout, Card, IconSlot, SectionHeader, Switch, cx } from "../../ui";
import { HINT } from "../settings-styles";

interface AutoUnlockSettingProps {
  /** The vault picked at the top of Settings > Vaults (it is in front while Settings shows it). */
  vault: SettingsVault;
  /** The Security tab's NoticeCard, with its icon. */
  notice: (children: ReactNode) => ReactNode;
}

function unusableText(status: StartupStatus): string {
  if (status.store.reason === "weak") {
    return "Automatic unlock needs a system keyring, such as GNOME Keyring or KWallet. Conduit can't find one, so it can't keep your password safe on this computer.";
  }
  if (status.platform === "win32") return "Automatic unlock needs the system credential store, and it isn't available on this computer.";
  return "Automatic unlock needs the system keychain, and it isn't available on this computer.";
}

/** Settings > Vaults > Security > Automatic Unlock (docs/AUTO_UNLOCK.md 2.5). */
export default function AutoUnlockSetting({ vault, notice }: AutoUnlockSettingProps) {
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
      return notice(
        <div>
          <p className="text-body text-ink-muted">Automatic unlock is for personal vaults. Team vaults already open without a password on this computer.</p>
          {saved.map((p) => (
            <p key={p} className={`mt-1 ${HINT}`}>
              {vaultName(p)} unlocks automatically on this computer.{" "}
              <Button variant="link" size="sm" onClick={() => void turnOff(vaultName(p), p)} disabled={busy}>
                Turn Off
              </Button>
            </p>
          ))}
        </div>,
      );
    }
    if (!status.store.usable) return notice(<p className="text-body text-ink-muted">{unusableText(status)}</p>);
    const on = autoUnlockOnFor(status, personalId);
    return (
      <div className="space-y-3">
        <Card className="flex items-center justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <IconSlot icon="lockOpen" size={20} className={cx("shrink-0", on ? "text-(--c-accent)" : "text-ink-muted")} />
            <div className="min-w-0">
              <p className="text-body font-semibold text-ink">Unlock automatically at startup</p>
              <p className={`mt-0.5 ${HINT}`}>
                {on ? `${name} opens without the master password when Conduit starts` : `Open ${name} without the master password when Conduit starts`}
              </p>
            </div>
          </div>
          <Switch
            checked={on}
            onChange={(next) => (next ? setShowWarning(true) : void turnOff(name, path))}
            disabled={busy}
            label="Unlock automatically at startup"
          />
        </Card>
        {error && <Callout tone="danger">{error}</Callout>}
        {on && (
          <>
            <Callout tone="warning">{AUTO_UNLOCK_SHORT_WARNING}</Callout>
            <p className={HINT}>Your master password is kept in the {status.store.storeName} on this computer.</p>
          </>
        )}
      </div>
    );
  })();

  return (
    <div>
      <SectionHeader title="Automatic Unlock" />
      {body}
      {showWarning && <AutoUnlockWarningDialog mode="settings" layer="stacked" onClose={() => setShowWarning(false)} />}
    </div>
  );
}
