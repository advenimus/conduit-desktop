import { useState } from "react";
import { CircleCheckIcon, FingerprintIcon, LockIcon } from "../../lib/icons";
import { biometricName } from "../../lib/biometric-copy";
import { useStartUnlockStore, type StartUnlockVault } from "../../stores/startUnlockStore";
import { Button, Callout, Dialog, FormField, PasswordInput } from "../ui";

function How({ vault }: { vault: StartUnlockVault }) {
  if (vault.open) {
    return (
      <span className="inline-flex items-center gap-1 text-meta text-success">
        <CircleCheckIcon size={16} />
        Open
      </span>
    );
  }
  const Icon = vault.touchId ? FingerprintIcon : LockIcon;
  return (
    <span className="inline-flex items-center gap-1 text-meta text-ink-muted">
      <Icon size={16} />
      {vault.touchId ? biometricName() : "Password"}
    </span>
  );
}

function PasswordRow({ vault, busy, error }: { vault: StartUnlockVault; busy: boolean; error: string | undefined }) {
  const [password, setPassword] = useState("");
  const submit = () => {
    if (busy || password.length === 0) return;
    void useStartUnlockStore.getState().password(vault.vaultId, password);
  };
  return (
    <div className="flex items-end gap-2 pt-2">
      <FormField label={`Master password for ${vault.name}`} error={error} className="flex-1">
        <PasswordInput
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          disabled={busy}
        />
      </FormField>
      <Button onClick={submit} disabled={busy || password.length === 0}>
        Unlock {vault.name}
      </Button>
    </div>
  );
}

function VaultRow({ vault, busy, error, asksPassword }: { vault: StartUnlockVault; busy: boolean; error: string | undefined; asksPassword: boolean }) {
  return (
    <li className="border-b border-stroke px-3 py-2 last:border-b-0" data-cv-start-unlock-vault={vault.name}>
      <div className="flex items-center justify-between gap-3">
        <span className="truncate font-medium">{vault.name}</span>
        <How vault={vault} />
      </div>
      {asksPassword ? <PasswordRow vault={vault} busy={busy} error={error} /> : error && <p className="pt-1 text-meta text-danger">{error}</p>}
    </li>
  );
}

function Prompt({ vaults }: { vaults: readonly StartUnlockVault[] }) {
  const errors = useStartUnlockStore((s) => s.errors);
  const busy = useStartUnlockStore((s) => s.busy);
  const touchIdLocked = vaults.some((v) => v.touchId && !v.open);
  // A Touch ID (or Windows Hello) vault asks for its password once the prompt could not open it.
  const asksPassword = (v: StartUnlockVault) => !v.open && (!v.touchId || errors[v.vaultId] !== undefined);
  const skip = () => void useStartUnlockStore.getState().skip();

  return (
    <Dialog
      open
      icon="lock"
      title="Unlock your trusted vaults"
      width={520}
      closeOnEscape
      onClose={skip}
      data-cv-start-unlock=""
      footer={
        <>
          <Button onClick={skip} disabled={busy}>
            Not now
          </Button>
          {touchIdLocked && (
            <Button variant="primary" icon="fingerprint" onClick={() => void useStartUnlockStore.getState().touchId()} loading={busy} loadingLabel="Unlocking...">
              Unlock with {biometricName()}
            </Button>
          )}
        </>
      }
    >
      <p className="text-ink-muted">Agents can use these vaults after you unlock them. They stay open until Conduit quits.</p>
      <ul className="rounded-md border border-stroke">
        {vaults.map((v) => (
          <VaultRow key={v.vaultId} vault={v} busy={busy} error={errors[v.vaultId]} asksPassword={asksPassword(v)} />
        ))}
      </ul>
      {errors[""] && <Callout tone="danger">{errors[""]}</Callout>}
      <p className="text-meta text-ink-muted">If you skip, chats that need a skipped vault wait. You can unlock a vault later from the vault list.</p>
    </Dialog>
  );
}

/** Once per app start: one Touch ID (Windows Hello on Windows) prompt opens the trusted vaults set up for it; the rest ask for their password. */
export default function StartUnlockDialog() {
  const vaults = useStartUnlockStore((s) => s.vaults);
  if (vaults === null) return null;
  return <Prompt vaults={vaults} />;
}
