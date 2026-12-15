import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";
import { IconSlot, type IconSource } from "./IconSlot";

export interface InlineNoteProps extends ComponentPropsWithRef<"div"> {
  /** 16px, muted. */
  icon?: IconSource;
  /** A quiet trailing control, such as a link Button or a small IconButton. */
  action?: ReactNode;
}

/** One quiet line in a flow, with no box: a transcript event, a one-time tip, a status note. */
export function InlineNote({ icon, action, className, children, ...rest }: InlineNoteProps) {
  return (
    <div className={cx("flex min-h-7 items-center gap-2 text-body text-ink-muted", className)} {...rest}>
      {icon && <IconSlot icon={icon} className="shrink-0" />}
      <div className="min-w-0 flex-1">{children}</div>
      {action != null && <div className="flex shrink-0 items-center gap-1">{action}</div>}
    </div>
  );
}
