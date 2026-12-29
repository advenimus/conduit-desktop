import { useState } from "react";
import PasswordGeneratorDialog from "./PasswordGeneratorDialog";
import { IconButton } from "@conduit/design-system";

interface PasswordGenerateButtonProps {
  onPasswordGenerated: (password: string) => void;
}

export default function PasswordGenerateButton({
  onPasswordGenerated,
}: PasswordGenerateButtonProps) {
  const [showDialog, setShowDialog] = useState(false);

  return (
    <>
      <IconButton size="sm" icon="key" label="Password generator" onClick={() => setShowDialog(true)} />
      {showDialog && (
        <PasswordGeneratorDialog
          onClose={() => setShowDialog(false)}
          onUsePassword={(pw) => {
            onPasswordGenerated(pw);
            setShowDialog(false);
          }}
        />
      )}
    </>
  );
}
