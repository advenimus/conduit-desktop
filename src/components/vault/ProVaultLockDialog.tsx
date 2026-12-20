import { Button, Dialog } from "../ui";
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
      title="Team vault in use"
      tone="warn"
      width={440}
      hideClose
      closeOnEscape={false}
      onClose={onCancel}
      footer={
        <>
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" onClick={onRetry}>
            Try again
          </Button>
        </>
      }
    >
      <p>
        Without the Team plan, one person can use a team vault at a time. <SeePlansLink />
      </p>
      <dl className="space-y-1">
        <div className="flex items-center gap-2">
          <dt className="text-ink-muted">In use by</dt>
          <dd className="text-ink">{lockedByEmail}</dd>
        </div>
        <div className="flex items-center gap-2">
          <dt className="text-ink-muted">Since</dt>
          <dd className="text-ink">{formatLockTime(lockedAt)}</dd>
        </div>
      </dl>
    </Dialog>
  );
}
