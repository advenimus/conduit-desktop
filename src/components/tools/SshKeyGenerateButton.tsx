import { useState } from "react";
import SshKeyGeneratorDialog from "./SshKeyGeneratorDialog";
import { IconButton } from "@conduit/design-system";

interface SshKeyGenerateButtonProps {
  onKeyGenerated: (privateKey: string) => void;
  onFullKeyGenerated?: (result: { privateKey: string; publicKey: string; fingerprint: string }) => void;
}

export default function SshKeyGenerateButton({
  onKeyGenerated,
  onFullKeyGenerated,
}: SshKeyGenerateButtonProps) {
  const [showDialog, setShowDialog] = useState(false);

  return (
    <>
      <IconButton size="sm" icon="key" label="SSH key generator" onClick={() => setShowDialog(true)} />
      {showDialog && (
        <SshKeyGeneratorDialog
          onClose={() => setShowDialog(false)}
          onUseKey={(key, fullResult) => {
            onKeyGenerated(key);
            if (fullResult && onFullKeyGenerated) {
              onFullKeyGenerated(fullResult);
            }
            setShowDialog(false);
          }}
        />
      )}
    </>
  );
}
