import { useId, useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { ChevronDownIcon, ChevronRightIcon } from "../../icons";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";

export interface DisclosureProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  /** The row's label. Machine names (tool names, hosts) are passed in mono by the caller. */
  label: ReactNode;
  /** 16px, muted, after the chevron. */
  icon?: IconSource;
  /** Right side of the row: a time, a count, a StatusText. */
  meta?: ReactNode;
  /** Muted lines under the row, shown open or closed, above the panel: a second name, who answered. */
  summary?: ReactNode;
  /** Keeps the closed panel in the DOM, hidden, so its text stays searchable and readable by hooks. */
  keepMounted?: boolean;
  /** Controlled open state; leave undefined to let the row keep its own. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The opened content sits on the page instead of in a well: a list of rows that bring their own hover. */
  flush?: boolean;
  children: ReactNode;
}

/** A one-line row that opens: no box at rest, and the opened content sits in a well under it. */
export function Disclosure({ label, icon, meta, summary, keepMounted = false, open, defaultOpen = false, onOpenChange, flush = false, className, children, ...rest }: DisclosureProps) {
  const [ownOpen, setOwnOpen] = useState(defaultOpen);
  const shown = open ?? ownOpen;
  const panelId = useId();
  const Chevron = shown ? ChevronDownIcon : ChevronRightIcon;
  const toggle = () => {
    const next = !shown;
    if (open === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };
  return (
    <div className={className} {...rest}>
      <button
        type="button"
        aria-expanded={shown}
        aria-controls={panelId}
        onClick={toggle}
        className={cx(
          // 4px in, a 16px chevron and 4px: the label starts 24px in, where the lines under it start.
          "flex h-row w-full min-w-0 items-center gap-1 rounded-md pl-1 pr-2 text-left text-body text-ink-secondary focus-ring hover:bg-hover active:bg-selected",
          COLOR_TRANSITION,
        )}
      >
        <Chevron size={16} className="shrink-0 text-ink-muted" />
        {icon && <IconSlot icon={icon} className="mr-1 shrink-0 text-ink-muted" />}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {meta != null && <span className="flex shrink-0 items-center gap-2 pl-1 text-meta text-ink-muted tabular-nums">{meta}</span>}
      </button>
      {summary != null && <div className={cx("flex flex-col text-meta text-ink-muted", icon ? "pl-12" : "pl-6")}>{summary}</div>}
      {(shown || keepMounted) && (
        <div id={panelId} hidden={!shown} className={cx("mt-1 text-body", flush ? "text-ink" : "rounded-md bg-well p-3 text-ink-secondary")}>
          {children}
        </div>
      )}
    </div>
  );
}
