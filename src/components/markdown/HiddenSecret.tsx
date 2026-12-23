import { LockIcon } from "../../lib/icons";
import { Tag } from "../ui";

/**
 * A plain-text secret an older app left in notes. The main process keeps its value and shows the
 * window only a token; Encrypt now turns it into a secret that can be copied.
 */
export default function HiddenSecret() {
  return (
    <Tag data-cv-hidden-secret="" tone="warning" icon={LockIcon} className="align-baseline" title="Saved without encryption by an older app. Use Encrypt now to copy it.">
      Unencrypted secret
    </Tag>
  );
}
