import { useState } from "react";
import { IconButton } from "@conduit/design-system";
import { toast } from "../common/Toast";
import { copySecret } from "../../lib/copySecret";
import { SecretPill, useCopied } from "./SecretChip";

interface SecretSpanProps {
  secret: string;
}

export default function SecretSpan({ secret }: SecretSpanProps) {
  // Revealing names the secret it was for, so a span reused for another secret shows that one hidden.
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copied, setCopied] = useCopied();
  const revealed = revealedSecret === secret;

  const handleCopy = async () => {
    try {
      await copySecret(secret);
      setCopied(secret);
      toast.success("Secret copied");
    } catch {
      toast.error("Failed to copy secret");
    }
  };

  return (
    <SecretPill
      actions={
        <>
          <IconButton
            size="sm"
            className="-my-px"
            icon={revealed ? "eyeOff" : "eye"}
            label={revealed ? "Hide secret" : "Reveal secret"}
            onClick={() => setRevealedSecret(revealed ? null : secret)}
          />
          {revealed && (
            <IconButton
              size="sm"
              className="-my-px"
              icon={copied === secret ? "check" : "copy"}
              tone={copied === secret ? "success" : "default"}
              label="Copy secret"
              onClick={() => void handleCopy()}
            />
          )}
        </>
      }
    >
      {revealed ? (
        <span className="font-mono font-normal allow-select">{secret}</span>
      ) : (
        // Clipped outside the blur, so it stays inside the chip.
        <span className="block max-w-48 overflow-hidden">
          <span className="block truncate font-mono font-normal blur-sm select-none">{secret}</span>
        </span>
      )}
    </SecretPill>
  );
}
