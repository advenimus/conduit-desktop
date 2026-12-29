import { useState } from "react";
import { toast } from "../common/Toast";
import { Button, Checkbox, Dialog, ReadOutCode } from "@conduit/design-system";
import { copySecret } from "../../lib/copySecret";

interface RecoveryPassphraseDialogProps {
  passphrase: string;
  onConfirm: () => void;
}

/**
 * Modal shown after identity key generation.
 * Displays the recovery passphrase, a code in groups of four, for the user to save; it cannot be dismissed before that.
 */
export default function RecoveryPassphraseDialog({
  passphrase,
  onConfirm,
}: RecoveryPassphraseDialogProps) {
  const [copied, setCopied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const groups = passphrase.split("-");

  const handleCopy = async () => {
    try {
      await copySecret(passphrase);
    } catch (err) {
      console.error("[vault] Failed to copy the recovery passphrase:", err);
      toast.error("Could not copy the passphrase", "Write it down instead.");
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    toast.success("Recovery passphrase copied");
  };

  return (
    <Dialog
      open
      title="Save your recovery passphrase"
      icon="key"
      tone="warn"
      width={440}
      hideClose
      closeOnEscape={false}
      footer={
        <>
          <Button icon={copied ? "check" : "copy"} onClick={() => void handleCopy()}>
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button variant="primary" onClick={onConfirm} disabled={!confirmed}>
            I've saved it
          </Button>
        </>
      }
    >
      <p>You need it to open team vaults on a new device, and it cannot be recovered if lost.</p>

      <ReadOutCode>
        {/* Four to a line, so a person reading it out keeps their place. */}
        <span className="mx-auto grid w-max grid-cols-4 gap-x-4 gap-y-2">
          {groups.map((group, i) => (
            <span key={i}>{group}</span>
          ))}
        </span>
      </ReadOutCode>

      <Checkbox checked={confirmed} onChange={setConfirmed}>
        I saved my recovery passphrase somewhere safe
      </Checkbox>
    </Dialog>
  );
}
