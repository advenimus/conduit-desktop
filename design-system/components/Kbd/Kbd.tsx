import type { ComponentPropsWithRef } from "react";
import { cx } from "../shared/cx";

export interface KbdProps extends ComponentPropsWithRef<"kbd"> {
  /** Inside a filled button: a white border and text. */
  onFilled?: boolean;
}

export function Kbd({ onFilled = false, className, ...rest }: KbdProps) {
  return (
    <kbd
      className={cx(
        // Not the code font: its Mac key signs come out too small to read at this size.
        "inline-flex h-5 min-w-5 items-center justify-center rounded border px-1.5 font-sans text-meta font-normal whitespace-nowrap tabular-nums",
        onFilled ? "border-white/40 text-white" : "border-line-strong text-ink-muted",
        className,
      )}
      {...rest}
    />
  );
}
