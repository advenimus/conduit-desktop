import { useEntryStore } from "../../stores/entryStore";
import { CopyIcon, KeyboardIcon, LockIcon } from "../../lib/icons";
import { Tag } from "../ui";
import { copySecretRef, typeSecretRef, type SecretRef } from "../../lib/entryLogin";

interface SecretChipProps extends SecretRef {
  label: string | null;
}

const ICON_BUTTON =
  "inline-flex items-center rounded p-0 text-ink-muted transition-[color] duration-100 hover:text-ink";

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
    <Tag
      tone={missing ? "danger" : "neutral"}
      icon={LockIcon}
      className="align-baseline"
      data-cv-secret-chip={id}
      title={missing ? "This secret is not in the vault any more" : undefined}
    >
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
    </Tag>
  );
}
