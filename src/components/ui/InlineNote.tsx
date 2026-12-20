import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";
import { IconSlot, type IconSource } from "./IconSlot";
import type { StatusTone } from "./StatusDot";

export interface InlineNoteProps extends ComponentPropsWithRef<"div"> {
  /** 16px; it takes the line's colour unless a tone is set. */
  icon?: IconSource;
  /** Colours the icon only; the text stays quiet. */
  tone?: StatusTone;
  /** "strong" text is secondary instead of muted, for a note that asks something. */
  emphasis?: "muted" | "strong";
  /** "sm" is a 24px line of 12px text, for notes beside meta text. */
  size?: "sm" | "md";
  /** A quiet trailing control, such as a link Button or a small IconButton. */
  action?: ReactNode;
}

const ICON_TONE: Readonly<Record<StatusTone, string>> = {
  neutral: "",
  info: "text-info",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};

/** One quiet line in a flow, with no box: a transcript event, a one-time tip, a status note. */
export function InlineNote({ icon, tone = "neutral", emphasis = "muted", size = "md", action, className, children, ...rest }: InlineNoteProps) {
  return (
    <div
      className={cx(
        "flex items-center gap-2",
        size === "sm" ? "min-h-6 text-meta" : "min-h-7 text-body",
        emphasis === "strong" ? "text-ink-secondary" : "text-ink-muted",
        className,
      )}
      {...rest}
    >
      {icon && <IconSlot icon={icon} className={cx("shrink-0", ICON_TONE[tone])} />}
      <div className="min-w-0 flex-1">{children}</div>
      {action != null && <div className="flex shrink-0 items-center gap-1">{action}</div>}
    </div>
  );
}
