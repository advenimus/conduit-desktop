import { AlertTriangleIcon, CloudOffIcon, DevicesIcon, LoaderIcon, WifiOffIcon, type IconComponent } from "@conduit/design-system/icons";
import { Button, IconButton, Spinner, Tag, cx } from "@conduit/design-system";
import { useSyncStore } from "../../stores/syncStore";
import { useVaultStore } from "../../stores/vaultStore";
import { activeStatus } from "../../stores/sync-reducers";
import type { SyncStatus } from "../../types/sync";
import { useFrontVaultName } from "../vault-panel/useFrontVaultName";
import { statusDetail, statusLabel, statusTone, type StatusTone } from "./sync-copy";

const QUIET = "text-ink-muted";

const TONE_CLASS: Readonly<Record<StatusTone, string>> = {
  ok: QUIET,
  busy: QUIET,
  warn: "text-warning",
  error: "text-danger",
  off: QUIET,
};

function iconFor(status: SyncStatus, killSwitch: boolean): IconComponent {
  if (killSwitch) return CloudOffIcon;
  if (status.kind === "offline") return WifiOffIcon;
  if (status.kind === "syncing" || status.kind === "waiting") return LoaderIcon;
  if (status.kind === "up-to-date") return DevicesIcon;
  return AlertTriangleIcon;
}

/** The icon button's drawing while a sync runs. */
const TurningIcon: IconComponent = () => <Spinner />;

function openSyncSettings(): void {
  document.dispatchEvent(new CustomEvent("conduit:settings", { detail: { tab: "sync" } }));
}

/** Sidebar status of personal-vault sync: Up to date, Syncing, Waiting, Paused, "3 to review". */
export default function PersonalSyncIndicator() {
  const vaultType = useVaultStore((s) => s.vaultType);
  const vaultName = useFrontVaultName();
  const state = useSyncStore((s) => s.state);
  const status = activeStatus(state);
  if (vaultType !== "personal" || state === null || status === null) return null;

  const killSwitch = state.killSwitch;
  const Icon = iconFor(status, killSwitch);
  const label = statusLabel(status, killSwitch);
  const detail = statusDetail(status);
  const review = status.conflictCount;
  const tone = TONE_CLASS[statusTone(status, killSwitch)];

  return (
    <div className="flex items-center gap-0.5">
      {/* The wrapper carries the warning or error color; a quiet one is the button's own. */}
      <span className={cx("flex", tone)}>
        <IconButton
          icon={Icon === LoaderIcon ? TurningIcon : Icon}
          tone={tone === QUIET ? "default" : "inherit"}
          onClick={openSyncSettings}
          title={`${vaultName ? `${vaultName}: ` : ""}${detail ? `${label}. ${detail}` : label}`}
          label={vaultName ? `Sync for ${vaultName}: ${label}` : `Sync: ${label}`}
        />
      </span>
      {review > 0 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => useSyncStore.getState().openView({ kind: "review", row: null })}
          data-cv-review-button
          title="Review changes from your other devices"
        >
          <Tag tone="warning" className="tabular-nums">{review} to review</Tag>
        </Button>
      )}
    </div>
  );
}
