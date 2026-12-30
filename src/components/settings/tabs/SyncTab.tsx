import { useEffect, useState } from "react";
import { useSyncStore } from "../../../stores/syncStore";
import { useTierStore } from "../../../stores/tierStore";
import { useAuthStore } from "../../../stores/authStore";
import { activeStatus } from "../../../stores/sync-reducers";
import { errorText } from "../../../lib/errorText";
import { toast } from "../../common/Toast";
import SyncDevicesList from "../../sync/SyncDevicesList";
import SyncNoticeList from "../../sync/SyncNoticeList";
import { Button, SettingsRow } from "@conduit/design-system";
import SeePlansLink from "../../upgrade/SeePlansLink";
import { HINT } from "../settings-styles";
import { SettingsEmpty, SettingsSection } from "../SettingsSection";
import type { SettingsVault } from "../vaults/settingsVault";
import { ownerLineText, planLimitText, releaseAfterText, statusDetail, statusLabel } from "../../sync/sync-copy";

function StatusBlock() {
  const state = useSyncStore((s) => s.state);
  const status = activeStatus(state);
  const [syncing, setSyncing] = useState(false);
  if (state === null || status === null) {
    const shared = state?.vault?.shared === true;
    return <SettingsEmpty title={shared ? "Sync is off for this vault until the next unlock." : "Unlock a vault stored in a synced folder to see its sync status."} />;
  }
  const syncNow = async () => {
    setSyncing(true);
    try {
      await useSyncStore.getState().syncNow();
    } catch (err) {
      toast.error("Could not sync", errorText(err, "Try again."));
    } finally {
      setSyncing(false);
    }
  };
  const open = useSyncStore.getState().openView;
  const detail = statusDetail(status);
  return (
    <>
      <SettingsRow
        data-cv-sync-status=""
        title={<span data-cv-sync-status-label="">{statusLabel(status, state.killSwitch)}</span>}
        description={detail ? <span data-cv-sync-status-detail="" className="tabular-nums">{detail}</span> : undefined}
        control={
          <Button size="sm" loading={syncing} loadingLabel="Syncing..." onClick={() => void syncNow()}>
            Sync now
          </Button>
        }
      />
      <div className="flex flex-wrap gap-2 py-3">
        <Button size="sm" onClick={() => open({ kind: "review", row: null })}>
          Review changes{status.conflictCount > 0 ? ` (${status.conflictCount})` : ""}
        </Button>
        <Button size="sm" onClick={() => open({ kind: "recently-deleted" })}>Recently deleted</Button>
        <Button size="sm" onClick={() => open({ kind: "other-copies" })}>Other copies</Button>
      </div>
      <div className="pb-3 empty:hidden">
        <SyncNoticeList />
      </div>
    </>
  );
}

/** S11 owner line; the owner (signed in) gets [Release this vault...] (S12), disabled during the cooldown. */
function OwnerBlock() {
  const ownership = useSyncStore((s) => s.state?.ownership ?? null);
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const line = ownerLineText(ownership, signedIn);
  if (line === null) return null;
  const owner = ownership?.kind === "owner" ? ownership : null;
  const tooSoon = owner !== null && owner.releaseAfterMs !== null && owner.releaseAfterMs > Date.now();
  return (
    <SettingsRow
      data-cv-sync-owner={ownership?.kind ?? ""}
      title={<span data-cv-sync-owner-line="">{line}</span>}
      control={
        owner !== null &&
        signedIn && (
          <Button size="sm" disabled={tooSoon} onClick={() => useSyncStore.getState().setReleaseDialogOpen(true)}>
            Release this vault...
          </Button>
        )
      }
    >
      {owner !== null && signedIn && tooSoon && owner.releaseAfterMs !== null && <p className={HINT}>{releaseAfterText(owner.releaseAfterMs)}</p>}
    </SettingsRow>
  );
}

/**
 * Settings > Vaults > Sync: plan limit, then status, devices and review tools of the vault picked at
 * the top (the picker brings it to front, and the sync store follows the front vault). Sync itself
 * has no on/off switch.
 */
export default function SyncTab({ vault }: { vault: SettingsVault | null }) {
  const vaultType = vault?.kind ?? null;
  const stateLimit = useSyncStore((s) => s.state?.deviceLimit ?? null);
  const tierLimit = useTierStore((s) => s.maxOpenDevices);
  const engineRunning = useSyncStore((s) => activeStatus(s.state) !== null);
  const killSwitch = useSyncStore((s) => s.state?.killSwitch ?? false);
  const stateCap = useSyncStore((s) => s.state?.deviceCap ?? null);
  const tierCap = useTierStore((s) => s.accountMaxActiveDevices);
  const openLimit = stateLimit?.limit ?? tierLimit;

  useEffect(() => {
    void useSyncStore.getState().refresh();
  }, []);

  return (
    <div className="space-y-6">
      <SettingsSection title="Multi-device sync" description="Conduit merges changes from every device that opens a vault file in a synced folder." content="text">
        <div className="space-y-2">
          <p data-cv-sync-plan="" className={HINT}>
            {planLimitText(openLimit, stateCap ?? tierCap, stateLimit?.source === "dev-override")}
            {openLimit === 1 && (
              <>
                {" "}
                <SeePlansLink />
              </>
            )}
          </p>
          {vaultType === "team" && <p className={HINT}>Team vaults sync through your team.</p>}
          {killSwitch && <p data-cv-sync-paused="" className="text-meta text-warning">Conduit paused syncing for now. Your changes are saved on this device.</p>}
        </div>
      </SettingsSection>
      {vaultType === "personal" && (
        <SettingsSection title="Status">
          <OwnerBlock />
          <StatusBlock />
        </SettingsSection>
      )}
      {vaultType === "personal" && engineRunning && (
        <SettingsSection title="Devices" content="text">
          <SyncDevicesList />
        </SettingsSection>
      )}
    </div>
  );
}
