import { useState } from "react";
import type { SshKeyGenResult } from "../../utils/sshKeyTypes";
import { Button, CodeBlock, FIELD_LABEL_CLASS, Hint, IconButton, InlineCode, cx } from "@conduit/design-system";

interface SshKeyOutputProps {
  result: SshKeyGenResult;
  onCopyPublic: () => void;
  onCopyPrivate: () => void;
}

/** A label with its buttons at the right end. The buttons are taller than the line and must not make it taller. */
const HEAD = "mb-1 flex items-center justify-between gap-2";
const HEAD_ACTIONS = "-my-1.25 -mr-2 flex items-center gap-1";

/** Stands for a hidden key and fills its box. It says nothing about the key, not even its length. */
const HIDDEN_KEY = Array.from({ length: 7 }, () => "•".repeat(50)).join("\n");

/** The generated key pair, right of the settings in the SSH key generator. */
export default function SshKeyOutput({ result, onCopyPublic, onCopyPrivate }: SshKeyOutputProps) {
  const [showPrivateKey, setShowPrivateKey] = useState(false);

  return (
    <div className="min-w-0 space-y-4 border-l border-hairline pl-4">
      <div>
        <p className={cx("mb-1", FIELD_LABEL_CLASS)}>Fingerprint</p>
        <CodeBlock wrap>{result.fingerprint}</CodeBlock>
      </div>

      <div>
        <div className={HEAD}>
          <label className={FIELD_LABEL_CLASS}>Public key</label>
          <div className={HEAD_ACTIONS}>
            <Button variant="ghost" size="sm" icon="copy" onClick={onCopyPublic} title="Copy public key">
              Copy
            </Button>
          </div>
        </div>
        <CodeBlock wrap tabIndex={0} className="max-h-24 overflow-y-auto">
          {result.publicKey}
        </CodeBlock>
        <Hint className="mt-1">
          Add this to the server's <InlineCode size="meta">~/.ssh/authorized_keys</InlineCode>
        </Hint>
      </div>

      <div>
        <div className={HEAD}>
          <label className={FIELD_LABEL_CLASS}>Private key</label>
          <div className={HEAD_ACTIONS}>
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
        <CodeBlock wrap tabIndex={0} className="max-h-32 overflow-y-auto">
          {showPrivateKey ? result.privateKey : HIDDEN_KEY}
        </CodeBlock>
      </div>
    </div>
  );
}
