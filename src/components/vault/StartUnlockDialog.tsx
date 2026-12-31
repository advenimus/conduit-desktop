import { useEffect, useRef, useState } from "react";
import { CircleCheckIcon, FingerprintIcon, LockIcon } from "@conduit/design-system/icons";
import { biometricName } from "../../lib/biometric-copy";
import { useStartUnlockStore, type StartUnlockVault } from "../../stores/startUnlockStore";
import { titleWhenCut } from "../../lib/cutTitle";
import { Button, Callout, Card, cx, Dialog, FormField, PasswordInput } from "@conduit/design-system";

function How({ vault }: { vault: StartUnlockVault }) {
  if (vault.open) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-meta text-success">
        <CircleCheckIcon size={16} />
        Open
      </span>
    );
  }
  const Icon = vault.touchId ? FingerprintIcon : LockIcon;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-meta text-ink-muted">
      <Icon size={16} />
      {vault.touchId ? biometricName() : "Password"}
    </span>
  );
}

function PasswordRow({ vault, busy, error }: { vault: StartUnlockVault; busy: boolean; error: string | undefined }) {
  const [password, setPassword] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const tried = useRef(false);
  // The field is off while its password is tried; when that failed, it takes the keyboard back. Not the other rows' fields.
  useEffect(() => {
    if (busy || !tried.current) return;
    tried.current = false;
    if (error !== undefined) inputRef.current?.focus();
  }, [busy, error]);
  const submit = () => {
    if (busy || password.length === 0) return;
    tried.current = true;
    void useStartUnlockStore.getState().password(vault.vaultId, password);
  };
  return (
    <div className="flex items-start gap-3 pt-2">
      <FormField label={<span className="block truncate" onPointerEnter={titleWhenCut}>Master password for {vault.name}</span>} error={error} className="min-w-0 flex-1">
        <PasswordInput
          ref={inputRef}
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
      {/* Level with the field: the space of the field's label above it. One width, so the fields of all rows end at the same place. */}
      <div className="w-46 shrink-0 pt-5">
        <Button fullWidth onClick={submit} disabled={busy || password.length === 0}>
          <span className="truncate" onPointerEnter={titleWhenCut}>
            Unlock {vault.name}
          </span>
        </Button>
      </div>
    </div>
  );
}

function VaultRow({ vault, busy, error, asksPassword }: { vault: StartUnlockVault; busy: boolean; error: string | undefined; asksPassword: boolean }) {
  return (
    <li className={cx("px-3 pt-2", asksPassword ? "pb-3" : "pb-2")} data-cv-start-unlock-vault={vault.name}>
      <div className="flex min-h-6 items-center justify-between gap-3">
        <span className="truncate font-medium text-ink" onPointerEnter={titleWhenCut}>
          {vault.name}
        </span>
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
      <p>Agents can use these vaults once you unlock them.</p>
      <Card inset="none">
        <ul className="max-h-96 divide-y divide-hairline overflow-y-auto">
          {vaults.map((v) => (
            <VaultRow key={v.vaultId} vault={v} busy={busy} error={errors[v.vaultId]} asksPassword={asksPassword(v)} />
          ))}
        </ul>
      </Card>
      {errors[""] && <Callout tone="danger">{errors[""]}</Callout>}
      <p className="text-meta text-ink-muted">If you skip, chats that need a skipped vault wait until you unlock it from the vault list.</p>
    </Dialog>
  );
}

/** Once per app start: one Touch ID (Windows Hello on Windows) prompt opens the trusted vaults set up for it; the rest ask for their password. */
export default function StartUnlockDialog() {
  const vaults = useStartUnlockStore((s) => s.vaults);
  if (vaults === null) return null;
  return <Prompt vaults={vaults} />;
}
