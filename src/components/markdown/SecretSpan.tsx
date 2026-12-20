import { useState } from "react";
import { CopyIcon, EyeIcon, EyeOffIcon } from "../../lib/icons";
import { toast } from "../common/Toast";
import { copySecret } from "../../lib/copySecret";

interface SecretSpanProps {
  secret: string;
}

export default function SecretSpan({ secret }: SecretSpanProps) {
  // Revealing names the secret it was for, so a span reused for another secret shows that one hidden.
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const revealed = revealedSecret === secret;

  const handleCopy = async () => {
    try {
      await copySecret(secret);
      toast.success("Secret copied");
    } catch {
      toast.error("Failed to copy secret");
    }
  };

  return (
    <span className="inline-flex items-center gap-1">
      <span
        className={
          revealed
            ? "font-mono text-meta text-ink allow-select"
            : "font-mono text-meta text-ink blur-sm select-none"
        }
      >
        {secret}
      </span>
      <button
        type="button"
        onClick={() => setRevealedSecret(revealed ? null : secret)}
        className="inline-flex items-center rounded p-0 text-ink-muted transition-[color] duration-100 hover:text-ink"
        title={revealed ? "Hide secret" : "Reveal secret"}
      >
        {revealed ? <EyeOffIcon size={12} /> : <EyeIcon size={12} />}
      </button>
      {revealed && (
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center rounded p-0 text-ink-muted transition-[color] duration-100 hover:text-ink"
          title="Copy secret"
        >
          <CopyIcon size={12} />
        </button>
      )}
    </span>
  );
}
