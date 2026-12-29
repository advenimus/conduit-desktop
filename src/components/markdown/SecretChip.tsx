import { useEffect, useState, type HTMLAttributes, type ReactNode } from "react";
import { useEntryStore } from "../../stores/entryStore";
import { LockIcon } from "@conduit/design-system/icons";
import { cx, IconButton, IconSlot } from "@conduit/design-system";
import { copyInMain, typeSecretRef, type SecretRef } from "../../lib/entryLogin";

/** How long a copy button shows that it worked. */
const COPIED_MS = 2000;

/** Which thing was copied just now, such as a secret's id; none once the check has had its time. */
export function useCopied(): [string | null, (key: string) => void] {
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return [copied, setCopied];
}

export type SecretTone = "neutral" | "warning" | "danger";

// The line is drawn over the box, so it stays whole where a button's fill meets it.
const TONE: Readonly<Record<SecretTone, string>> = {
  neutral: "bg-well text-ink outline-plate-line",
  warning: "bg-waiting text-warning outline-waiting-line",
  danger: "bg-danger-bg text-danger outline-danger-border",
};

interface SecretPillProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: SecretTone;
  /** Small IconButtons at the chip's end. */
  actions?: ReactNode;
  children: ReactNode;
}

/** The one box of a secret in text: what it is or holds, and what can be done with it. */
export function SecretPill({ tone = "neutral", actions, className, children, ...rest }: SecretPillProps) {
  // A pixel up from the middle, so its words stand on the line of the words around it.
  return (
    <span
      className={cx(
        "relative -top-px my-px inline-flex min-h-5.5 max-w-full items-center rounded-md align-middle text-meta font-medium outline-1 -outline-offset-1",
        actions ? "pl-1.5" : "px-1.5",
        TONE[tone],
        className,
      )}
      {...rest}
    >
      <IconSlot icon={LockIcon} size={12} compact className={cx("mr-1 shrink-0", tone === "neutral" && "text-ink-muted")} />
      <span className="min-w-0 wrap-anywhere">{children}</span>
      {actions && <span className="ml-1 inline-flex shrink-0 items-center">{actions}</span>}
    </span>
  );
}

interface SecretChipProps extends SecretRef {
  label: string | null;
}

/**
 * An encrypted secret in notes or an article: shows its name, and copies or types the value. The
 * main process reads the value and copies or types it; the window never receives it.
 */
export default function SecretChip({ kind, id, field, pending, label }: SecretChipProps) {
  const target = useEntryStore((s) => s.hiddenEntries.find((e) => e.id === id) ?? s.entries.find((e) => e.id === id));
  const [copied, setCopied] = useCopied();

  const name = target?.name ?? label ?? "Secret";
  const suffix = pending ? " (new)" : field && field !== "password" ? ` ${field}` : "";
  const missing = !target;
  const ref: SecretRef = { kind, id, field, pending };

  const copy = async () => {
    if (await copyInMain("secret_ref_copy", { ref }, name)) setCopied(id);
  };

  return (
    <SecretPill
      tone={missing ? "danger" : "neutral"}
      data-cv-secret-chip={id}
      title={missing ? "This secret is not in the vault any more" : undefined}
      actions={
        missing ? undefined : (
          <>
            <IconButton
              size="sm"
              className="-my-px"
              icon={copied === id ? "check" : "copy"}
              tone={copied === id ? "success" : "default"}
              label={`Copy ${name}`}
              title="Copy"
              onClick={() => void copy()}
            />
            <IconButton size="sm" className="-my-px" icon="keyboard" label={`Type ${name}`} title="Type into the active session" onClick={() => void typeSecretRef(ref, name)} />
          </>
        )
      }
    >
      {name}
      {suffix}
    </SecretPill>
  );
}
