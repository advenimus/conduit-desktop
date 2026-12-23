import { useState } from "react";
import type { SshKeyGenResult } from "../../utils/sshKeyTypes";
import { Button, CodeBlock, FIELD_LABEL_CLASS, IconButton, InlineCode, cx } from "../ui";

interface SshKeyOutputProps {
  result: SshKeyGenResult;
  onCopyPublic: () => void;
  onCopyPrivate: () => void;
}

const KEY_AREA = "allow-select w-full resize-none rounded-md bg-code px-3 py-2 font-mono text-meta text-ink-secondary";

/** The generated key pair, right of the settings in the SSH key generator. */
export default function SshKeyOutput({ result, onCopyPublic, onCopyPrivate }: SshKeyOutputProps) {
  const [showPrivateKey, setShowPrivateKey] = useState(false);

  return (
    <div className="w-1/2 shrink-0 space-y-4 border-l border-divider pl-4">
      <div>
        <p className={cx("mb-1", FIELD_LABEL_CLASS)}>Fingerprint</p>
        <CodeBlock wrap>{result.fingerprint}</CodeBlock>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <label className={FIELD_LABEL_CLASS}>Public key</label>
          <Button variant="ghost" size="sm" icon="copy" onClick={onCopyPublic} title="Copy public key">
            Copy
          </Button>
        </div>
        <textarea readOnly value={result.publicKey} rows={3} className={KEY_AREA} />
        <p className="mt-1 text-meta text-ink-muted">
          Add this to the server's <InlineCode>~/.ssh/authorized_keys</InlineCode>
        </p>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <label className={FIELD_LABEL_CLASS}>Private key</label>
          <div className="flex items-center gap-1">
            <IconButton
              size="sm"
              icon={showPrivateKey ? "eyeOff" : "eye"}
              label={showPrivateKey ? "Hide" : "Show"}
              onClick={() => setShowPrivateKey(!showPrivateKey)}
            />
            <Button variant="ghost" size="sm" icon="copy" onClick={onCopyPrivate} title="Copy private key">
              Copy
            </Button>
          </div>
        </div>
        <textarea
          readOnly
          value={result.privateKey}
          rows={6}
          className={KEY_AREA}
          style={!showPrivateKey ? { color: "transparent", textShadow: "0 0 8px var(--color-ink-muted)" } : undefined}
        />
      </div>
    </div>
  );
}
