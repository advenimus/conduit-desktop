import { useState } from "react";
import { useAuthStore } from "../../stores/authStore";
import { useSyncStore } from "../../stores/syncStore";
import { useVaultStore } from "../../stores/vaultStore";
import type { VaultOwnership, VaultOwnershipRow } from "../../types/sync";
import { useOwnershipRows } from "./useOwnershipRows";
import SyncBanner from "./SyncBanner";
import { closeVaultById } from "../vault-panel/vault-actions";
import { makeOwnCopyWhileOpen, openTeamTrial, switchAccount, updateConduit } from "./plan-actions";
import { formatShortDate, releaseAfterText } from "./sync-copy";

const DISMISS_KEY_PREFIX = "conduit.ownershipBanner";

/** A soft-locked open vault, named, for its own banner. */
export interface HeldVault {
  readonly id: string;
  readonly name: string;
}

/** Closes the vault a banner is about; the other open vaults stay open. */
export function closeVault(vault: HeldVault): void {
  void closeVaultById(vault.id, vault.name);
}

/** S21: soft-locked because another account owns the vault. */
export function NotOwnerLockBanner({ vault }: { vault: HeldVault }) {
  return (
    <SyncBanner
      tone="lock"
      text={`${vault.name} belongs to another Conduit account. Your open connections keep running.`}
      actions={[{ label: "Close vault", onClick: () => closeVault(vault) }]}
    />
  );
}

/** S22: soft-locked until the app is updated. */
export function UpdateRequiredLockBanner({ vault }: { vault: HeldVault }) {
  return (
    <SyncBanner
      tone="lock"
      text={`Update Conduit to use ${vault.name}. Your open connections keep running.`}
      actions={[
        { label: "Update Conduit", primary: true, onClick: () => void updateConduit() },
        { label: "Close vault", onClick: () => closeVault(vault) },
      ]}
    />
  );
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Hidden for the rest of the day, per banner and what it is about: a vault, or the whole app (a local UI flag only). */
function useDismissedToday(kind: string, scope: string): readonly [boolean, () => void] {
  const key = `${DISMISS_KEY_PREFIX}.${kind}.${scope}`;
  const read = (): boolean => {
    try {
      return window.localStorage.getItem(key) === today();
    } catch {
      return false;
    }
  };
  const [dismissed, setDismissed] = useState(read);
  const dismiss = () => {
    try {
      window.localStorage.setItem(key, today());
    } catch {
      // Storage off: the banner hides until the next render of the app only.
    }
    setDismissed(true);
  };
  return [dismissed, dismiss] as const;
}

/** S7: open during another account's grace. */
function GraceBanner({ row, name, untilMs }: { row: VaultOwnershipRow; name: string; untilMs: number }) {
  const email = useAuthStore((s) => s.user?.email ?? null);
  const [dismissed, dismiss] = useDismissedToday("grace", row.lineageId);
  if (dismissed) return null;
  const signedIn = email === null ? "" : ` Signed in as ${email}.`;
  return (
    <SyncBanner
      tone="warn"
      text={`${name} belongs to another Conduit account. You can use it until ${formatShortDate(untilMs)}. The owner can move it into a Team vault and invite you.${signedIn}`}
      actions={[
        { label: "Switch account", onClick: () => void switchAccount() },
        { label: "Later", onClick: dismiss },
        { label: "Try Team free", onClick: openTeamTrial },
        // A private vault has no working copy to fork while open.
        ...(row.engine ? [{ label: "Make my own copy", primary: true, onClick: () => void makeOwnCopyWhileOpen(row.path, row.lineageId) }] : []),
      ]}
    />
  );
}

/** The release dialog acts on the vault in front, so this vault comes to front first. */
async function releaseVault(lineageId: string): Promise<void> {
  if (useVaultStore.getState().activeVaultId !== lineageId) await useVaultStore.getState().activateVault(lineageId);
  useSyncStore.getState().setReleaseDialogOpen(true);
}

/** S7b: the owner sees another account using the vault. */
function SharedBanner({ row, name, ownership }: { row: VaultOwnershipRow; name: string; ownership: Extract<VaultOwnership, { kind: "owner" }> }) {
  const [dismissed, dismiss] = useDismissedToday("shared", row.lineageId);
  if (dismissed || ownership.sharedUntilMs === null) return null;
  const tooSoon = ownership.releaseAfterMs !== null && ownership.releaseAfterMs > Date.now();
  return (
    <SyncBanner
      tone="info"
      text={`Another Conduit account is using ${name} until ${formatShortDate(ownership.sharedUntilMs)}.${tooSoon && ownership.releaseAfterMs !== null ? ` ${releaseAfterText(ownership.releaseAfterMs)}` : ""}`}
      actions={[
        { label: "Later", onClick: dismiss },
        { label: "Try Team free", onClick: openTeamTrial },
        { label: "Release this vault...", primary: true, disabled: tooSoon, onClick: () => void releaseVault(row.lineageId) },
      ]}
    />
  );
}

/** The grace (S7) or shared (S7b) banner of each open personal vault that has one. */
export function OwnershipBanners() {
  const rows = useOwnershipRows();
  const openVaults = useVaultStore((s) => s.openVaults);
  return (
    <>
      {rows.map((row) => {
        const open = openVaults.find((v) => v.id === row.lineageId);
        if (!open?.unlocked || row.ownership === null) return null;
        const name = open.displayName || row.fileName.replace(/\.conduit$/i, "");
        if (row.ownership.kind === "grace") return <GraceBanner key={`g:${row.lineageId}`} row={row} name={name} untilMs={row.ownership.untilMs} />;
        if (row.ownership.kind === "owner" && row.ownership.sharedUntilMs !== null && row.ownership.sharedUntilMs > Date.now()) {
          return <SharedBanner key={`s:${row.lineageId}`} row={row} name={name} ownership={row.ownership} />;
        }
        return null;
      })}
    </>
  );
}

/** Dev only (CONDUIT_DEV_IGNORE_OWNER_TAG): the owner tag check is off for the open personal vault. */
export function DevOwnerCheckBanner() {
  const skipped = useSyncStore((s) => s.state?.ownerCheckSkipped === true && s.state.vault?.shared === true);
  const isUnlocked = useVaultStore((s) => s.isUnlocked);
  const vaultType = useVaultStore((s) => s.vaultType);
  const [dismissed, dismiss] = useDismissedToday("devOwnerCheck", "app");
  if (dismissed || !skipped || !isUnlocked || vaultType !== "personal") return null;
  return <SyncBanner tone="warn" text="Owner check skipped (dev). This vault's owner tag is left as it is." actions={[]} onDismiss={dismiss} />;
}
