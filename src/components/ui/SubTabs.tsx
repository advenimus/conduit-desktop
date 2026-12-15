import type { ComponentPropsWithRef, HTMLAttributes, MouseEvent, ReactNode } from "react";
import { COLOR_TRANSITION, cx } from "./cx";
import { IconSlot } from "./IconSlot";
import { RowLeading, type RowLeadingContent } from "./ListRow";

export interface SubTabListProps extends ComponentPropsWithRef<"div"> {
  /** The tablist's accessible name. */
  label: string;
}

/** The strip of closable sub-tabs over a chat's sessions or a dashboard's articles; tabs sit on its bottom rule. */
export function SubTabList({ label, className, children, ...rest }: SubTabListProps) {
  return (
    <div role="tablist" aria-label={label} className={cx("flex min-w-0 items-end gap-0.5 overflow-x-auto", className)} {...rest}>
      {children}
    </div>
  );
}

export interface SubTabProps extends Omit<HTMLAttributes<HTMLElement>, "onSelect" | "title"> {
  selected: boolean;
  onSelect: () => void;
  /** An icon source draws at 16px; an element (an entry kind icon) sizes itself. */
  icon?: RowLeadingContent;
  label: ReactNode;
  /** After the label: a StatusDot, an unsaved-changes mark. */
  after?: ReactNode;
  /** Shows a close button; middle-click closes too. */
  onClose?: () => void;
  closeLabel?: string;
  /** The full name, for a label that gets cut off. */
  title?: string;
}

const TAB = "group flex h-7 max-w-56 shrink-0 items-center gap-2 rounded-t-md border border-b-0 px-2.5 text-body";
const tone = (selected: boolean) => (selected ? "border-divider bg-editor text-ink" : "border-transparent text-ink-muted hover:text-ink");

/** One sub-tab. Without onClose it is the tab button itself; with it, a role="tab" box holding the select and close buttons. */
export function SubTab({ selected, onSelect, icon, label, after, onClose, closeLabel, title, className, onAuxClick, ...rest }: SubTabProps) {
  const body = (
    <>
      <RowLeading leading={icon} />
      <span className="truncate">{label}</span>
      {after}
    </>
  );
  if (!onClose) {
    return (
      <button type="button" role="tab" aria-selected={selected} title={title} onClick={onSelect} className={cx(TAB, COLOR_TRANSITION, tone(selected), className)} {...rest}>
        {body}
      </button>
    );
  }
  return (
    <div
      role="tab"
      aria-selected={selected}
      title={title}
      className={cx(TAB, "pr-1", COLOR_TRANSITION, tone(selected), className)}
      onAuxClick={(e: MouseEvent<HTMLElement>) => {
        onAuxClick?.(e);
        if (e.button === 1) onClose();
      }}
      {...rest}
    >
      <button type="button" className="flex min-w-0 items-center gap-2" onClick={onSelect}>
        {body}
      </button>
      <button
        type="button"
        aria-label={closeLabel ?? "Close"}
        onClick={onClose}
        className={cx("flex size-5 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-hover hover:text-ink", COLOR_TRANSITION)}
      >
        <IconSlot icon="close" />
      </button>
    </div>
  );
}
