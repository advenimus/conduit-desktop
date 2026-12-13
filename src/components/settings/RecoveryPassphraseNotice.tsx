import { useEffect, useState } from "react";
import { invoke } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { toast } from "../common/Toast";
import RecoveryPassphraseDialog from "../vault/RecoveryPassphraseDialog";
import { Button, Callout } from "../ui";

interface RecoveryStatus {
  hasBackup: boolean;
  outdated: boolean;
  canRenew: boolean;
}

/**
 * Offers a new recovery passphrase when the user's backup was made with a 6-word passphrase. Only
 * the user can replace it: they must write the new one down, and the old one stops working.
 */
export default function RecoveryPassphraseNotice() {
  const [offer, setOffer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [passphrase, setPassphrase] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    invoke<RecoveryStatus | null>("identity_key_recovery_status")
      .then((status) => {
        if (!cancelled) setOffer(Boolean(status?.hasBackup && status.outdated && status.canRenew));
      })
      .catch((err) => console.warn("[team] Could not read the recovery backup:", err));
    return () => { cancelled = true; };
  }, []);

  const renew = async () => {
    setBusy(true);
    try {
      const result = await invoke<{ recoveryPassphrase: string }>("identity_key_renew_recovery");
      setPassphrase(result.recoveryPassphrase);
    } catch (err) {
      toast.error("Could not make a new recovery passphrase", errorText(err, "Try again."));
    } finally {
      setBusy(false);
    }
  };

  const saved = () => {
    setPassphrase(null);
    setOffer(false);
    toast.success("New recovery passphrase saved", "Your old passphrase no longer works.");
  };

  if (passphrase) return <RecoveryPassphraseDialog passphrase={passphrase} onConfirm={saved} />;
  if (!offer) return null;
  return (
    <Callout
      tone="warning"
      title="Make a new recovery passphrase"
      actions={
        <Button size="sm" variant="primary" loading={busy} onClick={() => void renew()}>
          Make New Passphrase
        </Button>
      }
    >
      Your recovery passphrase uses an older, shorter format. Make a new one and write it down. Your old
      passphrase stops working once you do.
    </Callout>
  );
}
