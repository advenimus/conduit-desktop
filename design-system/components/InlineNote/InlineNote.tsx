import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import type { StatusTone } from "../StatusDot/StatusDot";

export interface InlineNoteProps extends ComponentPropsWithRef<"div"> {
  /** 16px; it takes the line's color unless a tone is set. */
  icon?: IconSource;
  /** Colors the icon only; the text stays quiet. */
  tone?: StatusTone;
  /** "strong" text is secondary instead of muted, for a note that asks something. */
  emphasis?: "muted" | "strong";
  /** "sm" is a 24px line of 12px text, for notes beside meta text. */
  size?: "sm" | "md";
  /** A quiet trailing control, such as a link Button or a small IconButton. It goes under the words when they would get less than 10rem beside it. */
  action?: ReactNode;
}

interface Line {
  root: string;
  /** As high as one line, so the drawing stays on the first one when the words wrap. */
  drawing: string;
  /** The same for the action, until it wraps. A button in it reaches 1px past the line too. */
  action: string;
  /** A button given as the words is taller than the line: it takes no padding and reaches 1px past it each way. */
  words: string;
}

const LINE: Readonly<Record<"sm" | "md", Line>> = {
  sm: { root: "min-h-6 text-meta", drawing: "h-6", action: "min-h-6 [&>button]:-my-px", words: "py-1 has-[>button]:-my-px has-[>button]:py-0" },
  md: { root: "min-h-7 text-body", drawing: "h-7", action: "min-h-7 [&>button]:-my-px", words: "py-1 has-[>button]:-my-px has-[>button]:py-0" },
};

const ICON_TONE: Readonly<Record<StatusTone, string>> = {
  neutral: "",
  info: "text-info",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};

// The words ask for 10rem, or for all they need when that is less. An action that does not fit beside that goes under them.
const WORDS_ROOM = "min-w-0 grow shrink basis-[calc-size(max-content,min(size,10rem))]";

/** One quiet line in a flow, with no box: a transcript event, a one-time tip, a status note. */
export function InlineNote({ icon, tone = "neutral", emphasis = "muted", size = "md", action, className, children, ...rest }: InlineNoteProps) {
  const line = LINE[size];
  return (
    <div
      className={cx("flex items-center gap-2", line.root, emphasis === "strong" ? "text-ink-secondary" : "text-ink-muted", className)}
      {...rest}
    >
      {icon && (
        <span className={cx("flex shrink-0 items-center self-start", line.drawing)}>
          <IconSlot icon={icon} className={ICON_TONE[tone]} />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
        <div className={cx(WORDS_ROOM, "wrap-break-word", line.words)}>{children}</div>
        {action != null && <div className={cx("flex min-w-0 flex-wrap items-center gap-1 self-start", line.action)}>{action}</div>}
      </div>
    </div>
  );
}
