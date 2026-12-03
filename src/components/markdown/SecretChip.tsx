import { useEntryStore } from "../../stores/entryStore";
import { CopyIcon, KeyboardIcon, LockIcon } from "../../lib/icons";
import { copySecretRef, typeSecretRef, type SecretRef } from "../../lib/entryLogin";

interface SecretChipProps extends SecretRef {
  label: string | null;
}

const ICON_BUTTON =
  "inline-flex items-center p-0 border-0 bg-transparent text-ink-muted hover:text-ink cursor-pointer";

/**
 * An encrypted secret in notes or an article: shows its name, and copies or types the value. The
 * main process reads the value and copies or types it; the window never receives it.
 */
export default function SecretChip({ kind, id, field, pending, label }: SecretChipProps) {
  const target = useEntryStore((s) => s.hiddenEntries.find((e) => e.id === id) ?? s.entries.find((e) => e.id === id));

  const name = target?.name ?? label ?? "Secret";
  const suffix = pending ? " (new)" : field && field !== "password" ? ` ${field}` : "";
  const missing = !target;
  const ref: SecretRef = { kind, id, field, pending };

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-1.5 align-baseline text-label ${
        missing ? "border-danger text-danger" : "border-card-border bg-well text-ink"
      }`}
      data-cv-secret-chip={id}
      title={missing ? "This secret is not in the vault any more" : undefined}
    >
      <LockIcon size={12} className="text-ink-muted" />
      <span>
        {name}
        {suffix}
      </span>
      {!missing && (
        <>
          <button type="button" className={ICON_BUTTON} onClick={() => void copySecretRef(ref, name)} title="Copy" aria-label={`Copy ${name}`}>
            <CopyIcon size={12} />
          </button>
          <button type="button" className={ICON_BUTTON} onClick={() => void typeSecretRef(ref, name)} title="Type into the active session" aria-label={`Type ${name}`}>
            <KeyboardIcon size={12} />
          </button>
        </>
      )}
    </span>
  );
}
