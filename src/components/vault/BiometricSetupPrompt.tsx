import { quickUnlockCopy } from "../../lib/biometric-copy";
import { Button, Dialog } from "@conduit/design-system";

interface BiometricSetupPromptProps {
  onDismiss: () => void;
  onAccept: () => void;
}

/** Offered after the first password unlock of a vault. Escape dismisses it like Not now. */
export default function BiometricSetupPrompt({ onDismiss, onAccept }: BiometricSetupPromptProps) {
  return (
    <Dialog
      open
      title="Turn on Quick Unlock"
      width={384}
      hideClose
      onClose={onDismiss}
      footer={
        <>
          <Button onClick={onDismiss}>Not now</Button>
          <Button variant="primary" onClick={onAccept}>
            Turn on
          </Button>
        </>
      }
    >
      <p>{(quickUnlockCopy() ?? quickUnlockCopy("darwin"))?.setupOffer}</p>
    </Dialog>
  );
}
