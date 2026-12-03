import { LockIcon } from "../../lib/icons";

/**
 * A plain-text secret an older app left in notes. The main process keeps its value and shows the
 * window only a token; Encrypt now turns it into a secret that can be copied.
 */
export default function HiddenSecret() {
  return (
    <span
      data-cv-hidden-secret=""
      className="inline-flex items-center gap-1 rounded-full border border-warning px-1.5 align-baseline text-label text-ink-muted"
      title="Saved without encryption by an older app. Use Encrypt now to copy it."
    >
      <LockIcon size={12} />
      <span>Unencrypted secret</span>
    </span>
  );
}
