import { useRef, useState } from "react";
import { useVaultStore } from "../../stores/vaultStore";
import { useUsesTeamVaults } from "../../hooks/useUsesTeamVaults";
import { startupVaultsOf, useStartupVaultStore, type EnableProof, type StartupItem } from "../../stores/startupVaultStore";
import { errorText } from "../../lib/errorText";
import { toast } from "../common/Toast";
import { WRONG_PASSWORD, useFocusOnWrongPassword } from "./wrongPassword";
import { AUTO_UNLOCK_WARNING, PROOF_EXPIRED_MESSAGE, isMacPlatform, toastAutoUnlockOn, vaultFileName, vaultName } from "../../lib/startup-vault-copy";
import { Button, Callout, Dialog, FormField, PasswordInput, type DialogLayer } from "@conduit/design-system";

interface AutoUnlockWarningDialogProps {
  /** "after-unlock": the password was just proven in the unlock dialog. "settings": prove it now. */
  mode: "after-unlock" | "settings";
  layer?: DialogLayer;
  onClose: (turnedOn: boolean) => void;
}

interface ReplacementInput {
  /** Every startup vault; null is the last team vault rule. */
  readonly startup: readonly StartupItem[] | null;
  readonly currentPath: string;
  readonly name: string;
  readonly usesTeamVaults: boolean;
}

/** docs/AUTO_UNLOCK.md 2.2: what opening this vault at start changes, or null when it opens at start already. */
export function replacementLine({ startup, currentPath, name, usesTeamVaults }: ReplacementInput): string | null {
  if (startup === null) return usesTeamVaults ? `Conduit will open ${name} instead of your last team vault.` : `Conduit will open ${name} at startup.`;
  if (startup.length === 0) return `Conduit will open ${name} at startup.`;
  if (startup.some((v) => v.kind === "personal" && v.path === currentPath)) return null;
  return `Conduit will also open ${name} when it starts.`;
}

export default function AutoUnlockWarningDialog({ mode, layer, onClose }: AutoUnlockWarningDialogProps) {
  const { currentVaultPath, biometricAvailable, biometricEnabled, enableBiometric } = useVaultStore();
  const status = useStartupVaultStore((s) => s.status);
  const usesTeamVaults = useUsesTeamVaults();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The unlock proof from the unlock dialog lasts 120 s; after that the password is asked for here.
  const [needsPassword, setNeedsPassword] = useState(mode === "settings");

  const passwordRef = useRef<HTMLInputElement>(null);
  const wrongPassword = needsPassword && error === WRONG_PASSWORD.again;
  useFocusOnWrongPassword(passwordRef, wrongPassword);

  const path = currentVaultPath ?? "";
  const name = vaultName(path);
  const platform = status?.platform ?? null;
  const storeName = status?.store.storeName ?? "system keychain";
  const touchIdHere = isMacPlatform(platform) && biometricAvailable;
  const replacement = replacementLine({ startup: startupVaultsOf(status), currentPath: path, name, usesTeamVaults });

  const turnOn = async (proof: EnableProof) => {
    setBusy(true);
    setError(null);
    try {
      await useStartupVaultStore.getState().enable(proof);
      toastAutoUnlockOn(name, platform);
      onClose(true);
    } catch (err) {
      const message = errorText(err, "Couldn't turn on automatic unlock.");
      if (proof.kind === "recent-unlock" && message === PROOF_EXPIRED_MESSAGE) setNeedsPassword(true);
      else setError(message);
    } finally {
      setBusy(false);
    }
  };

  const useTouchIdInstead = async () => {
    setBusy(true);
    setError(null);
    try {
      await useStartupVaultStore.getState().addStartup({ kind: "personal", path });
      if (!biometricEnabled) await enableBiometric();
      toast.success(`${name} opens at startup`, "Touch ID unlocks it.");
      onClose(false);
    } catch (err) {
      setError(errorText(err, "Couldn't set up Touch ID for this vault."));
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (busy) return;
    if (!needsPassword) void turnOn({ kind: "recent-unlock" });
    else if (password.length > 0) void turnOn({ kind: "password", password });
  };

  return (
    <Dialog
      open
      title={`Unlock ${name} automatically?`}
      width={420}
      layer={layer}
      hideClose
      closeOnEscape
      closeOnScrim
      onClose={() => onClose(false)}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      data-cv-auto-unlock-warning=""
      footer={
        <>
          <Button onClick={() => onClose(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy || (needsPassword && password.length === 0)} loading={busy} loadingLabel="Turning on...">
            Turn on
          </Button>
        </>
      }
    >
      <p>
        Conduit will keep the master password for {vaultFileName(path)} in the {storeName} and open this vault when Conduit starts, without asking.
      </p>
      <Callout tone="warning">{AUTO_UNLOCK_WARNING}</Callout>
      {replacement && <p>{replacement}</p>}
      {needsPassword && (
        <>
          <p>
            {mode === "settings" ? "Enter your master password to turn this on." : "It's been a while since you unlocked. Enter your master password to turn this on."}
          </p>
          <FormField label="Master password" error={wrongPassword ? error : undefined}>
            <PasswordInput ref={passwordRef} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter master password" autoFocus disabled={busy} />
          </FormField>
          {touchIdHere && biometricEnabled && (
            <Button icon="fingerprint" fullWidth onClick={() => void turnOn({ kind: "biometric" })} disabled={busy}>
              Use Touch ID
            </Button>
          )}
        </>
      )}
      {touchIdHere && (
        <p className="text-meta text-ink-muted">
          Safer: open {name} at startup and unlock it with Touch ID.{" "}
          <Button variant="link" size="sm" onClick={() => void useTouchIdInstead()} disabled={busy}>
            Use Touch ID instead
          </Button>
        </p>
      )}
      {error && !wrongPassword && <Callout tone="danger">{error}</Callout>}
    </Dialog>
  );
}
