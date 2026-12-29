import type { ComponentPropsWithRef, ReactNode } from "react";
import { Callout } from "../Callout/Callout";
import { cx } from "../shared/cx";
import { Fact, FactList } from "../FactList/FactList";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { Tray, TrayHead, TraySheet } from "../TrayCard/TrayCard";

export interface ApprovalFact {
  label: string;
  value: ReactNode;
}

export interface ApprovalCardProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  /** The question, in a few words: "Run a command?". */
  title: ReactNode;
  icon?: IconSource;
  /** "danger" turns the mark red, for a question no setting can switch off. Say so in words too, beside the answers. */
  tone?: "warning" | "danger";
  /** Quiet words at the right of the title, such as "Waiting for your OK". */
  meta?: ReactNode;
  /** Words before the command: who asks, and for what. */
  children?: ReactNode;
  /** What would run, whole. Long code scrolls in its own box. */
  code?: ReactNode;
  /** The code's name for screen readers. */
  codeLabel?: string;
  /** A line under the code, such as "This is long. Scroll to read all of it before you answer." */
  codeNote?: ReactNode;
  /** Where it would happen: the asset, the vault. */
  facts?: readonly ApprovalFact[];
  /** Why it asks. */
  reason?: ReactNode;
  /** The answers: Button size="sm", the suggested one first. */
  actions?: ReactNode;
  /** The answer did not go through. */
  error?: ReactNode;
}

function Code({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div tabIndex={0} role="group" aria-label={label} className="max-h-48 overflow-y-auto rounded-md bg-well px-3 py-2 focus-ring">
        <pre className="allow-select font-mono text-meta whitespace-pre-wrap wrap-anywhere text-ink">{children}</pre>
      </div>
      {note && <p className="text-meta text-pretty text-ink-muted">{note}</p>}
    </div>
  );
}

/** One question that waits for the person: an amber tray with the question, and a sheet with what would happen and the answers. */
export function ApprovalCard({
  title,
  icon = "hand",
  tone = "warning",
  meta,
  children,
  code,
  codeLabel = "What it would do",
  codeNote,
  facts,
  reason,
  actions,
  error,
  className,
  ...rest
}: ApprovalCardProps) {
  return (
    <Tray tone="waiting" role="group" className={cx("focus-ring-outside", className)} {...rest}>
      <TrayHead tone="waiting" title={title} meta={meta} leading={<IconSlot icon={icon} className={tone === "danger" ? "text-danger" : "text-warning"} />} />
      <TraySheet tone="waiting" inset="text" className="flex flex-col gap-3 text-body text-ink-secondary">
        {children}
        {code && (
          <Code label={codeLabel} note={codeNote}>
            {code}
          </Code>
        )}
        {facts && facts.length > 0 && (
          <FactList size="meta">
            {facts.map(({ label, value }) => (
              <Fact key={label} label={label}>
                {value}
              </Fact>
            ))}
          </FactList>
        )}
        {reason && <p className="text-meta text-pretty text-ink-muted">{reason}</p>}
        {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
        {error && <Callout tone="danger">{error}</Callout>}
      </TraySheet>
    </Tray>
  );
}
