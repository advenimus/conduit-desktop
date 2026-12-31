import { useState, useEffect } from "react";
import { useVaultStore } from "../../stores/vaultStore";
import ProVaultLockDialog from "./ProVaultLockDialog";
import VaultIdentity from "./VaultIdentity";
import { useFocusAfterUnlock } from "./useFocusAfterUnlock";
import { BusyState, Button, Callout, Dialog } from "@conduit/design-system";
import { errorText } from "../../lib/errorText";

interface TeamVaultUnlockProps {
  teamVaultId: string;
  vaultName: string;
  onSuccess: () => void;
  onCancel: () => void;
}

/**
 * Team vault unlock dialog. No password prompt — VEK is unwrapped
 * automatically using the user's identity key. Shows a connecting
 * spinner while opening.
 */
export default function TeamVaultUnlock({
  teamVaultId,
  vaultName,
  onSuccess,
  onCancel,
}: TeamVaultUnlockProps) {
  const { openTeamVault } = useVaultStore();
  const [status, setStatus] = useState<"connecting" | "error" | "locked">("connecting");
  const [error, setError] = useState<string | null>(null);
  const [lockInfo, setLockInfo] = useState<{ lockedByEmail: string; lockedAt: string } | null>(null);

  const vaultOpened = useFocusAfterUnlock();
  const succeed = () => {
    vaultOpened();
    onSuccess();
  };

  const handleOpenError = (err: unknown) => {
    const errStr = errorText(err, "");
    // Check for structured vault lock error
    try {
      const parsed = JSON.parse(errStr);
      if (parsed.type === "VAULT_LOCKED") {
        setLockInfo({ lockedByEmail: parsed.lockedByEmail, lockedAt: parsed.lockedAt });
        setStatus("locked");
        return;
      }
    } catch { /* not JSON, fall through */ }
    setStatus("error");
    setError(errStr || "Failed to connect to team vault");
  };

  useEffect(() => {
    let cancelled = false;

    async function connect() {
      try {
        await openTeamVault(teamVaultId);
        if (!cancelled) {
          succeed();
        }
      } catch (err) {
        if (!cancelled) {
          handleOpenError(err);
        }
      }
    }

    connect();

    return () => {
      cancelled = true;
    };
  }, [teamVaultId]);

  const handleRetry = () => {
    setStatus("connecting");
    setError(null);
    setLockInfo(null);
    openTeamVault(teamVaultId)
      .then(succeed)
      .catch(handleOpenError);
  };

  // When vault is locked by another user, show ProVaultLockDialog instead
  if (status === "locked" && lockInfo) {
    return (
      <ProVaultLockDialog
        lockedByEmail={lockInfo.lockedByEmail}
        lockedAt={lockInfo.lockedAt}
        onRetry={handleRetry}
        onCancel={onCancel}
      />
    );
  }

  const footer =
    status === "error" ? (
      <>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" onClick={handleRetry}>
          Try again
        </Button>
      </>
    ) : status === "connecting" ? (
      <Button onClick={onCancel}>Cancel</Button>
    ) : undefined;

  return (
    <Dialog open title="Open team vault" width={400} hideClose closeOnEscape={false} onClose={onCancel} footer={footer}>
      <div className="space-y-4">
        <VaultIdentity team name={vaultName} />

        {status === "connecting" && <BusyState text="Connecting to team vault..." />}

        {status === "error" && <Callout tone="danger">{error}</Callout>}
      </div>
    </Dialog>
  );
}
