import { Button, Dialog, DialogHeader } from "../ui";
import SeePlansLink from "../upgrade/SeePlansLink";

interface ProVaultLockDialogProps {
  lockedByEmail: string;
  lockedAt: string;
  onRetry: () => void;
  onCancel: () => void;
}

function formatLockTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();

  const time = d.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });

  return isToday
    ? `${time} today`
    : `${time} on ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

/**
 * Shown when someone without the Team plan opens a team vault that another person has open.
 * Personal vaults use the take-over dialog instead (components/sync/TakeoverDialog).
 */
export default function ProVaultLockDialog({
  lockedByEmail,
  lockedAt,
  onRetry,
  onCancel,
}: ProVaultLockDialogProps) {
  return (
    <Dialog
      open
      title="Team Vault In Use"
      icon="lock"
      tone="warn"
      width={440}
      hideClose
      closeOnEscape={false}
      onClose={onCancel}
      layout="custom"
    >
      <div className="flex min-h-0">
        <div className="flex-1 min-w-0 pb-4">
          <DialogHeader />
          <div className="px-4 space-y-4 text-body">
            <p className="text-ink-secondary">
              Another person has this team vault open. Without the Team plan, one person can use it at a time. <SeePlansLink />
            </p>

            <div className="p-3 rounded-md bg-well border border-card-border space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-ink-muted">In use by:</span>
                <span className="text-ink font-medium">{lockedByEmail}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-ink-muted">Since:</span>
                <span className="text-ink">{formatLockTime(lockedAt)}</span>
              </div>
            </div>

            <div className="flex gap-2">
              <Button onClick={onCancel}>Cancel</Button>
              <Button icon="refresh" onClick={onRetry}>
                Try Again
              </Button>
            </div>
          </div>
        </div>

      </div>
    </Dialog>
  );
}
