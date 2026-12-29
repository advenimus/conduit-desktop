import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "../shared/cx";

/** "progress" is the scheme's color. The others say how good the amount is: a strong password, a limit that is nearly used up. */
export type ProgressBarTone = "progress" | "success" | "warning" | "danger";

export interface ProgressBarProps extends Omit<ComponentPropsWithRef<"div">, "children" | "role"> {
  /** What it measures, for screen readers: "Upload", "Password strength". */
  label: string;
  /** How much of `max`. Leave it out when nobody knows: a piece then runs along the bar until it is done. */
  value?: number;
  max?: number;
  /** What a screen reader says instead of the percentage: "Strong", "3 of 14 days". */
  valueText?: string;
  tone?: ProgressBarTone;
  /** Quiet words over the left end: "Strength", "File 1 of 3". */
  start?: ReactNode;
  /** Words over the right end: the amount, or a word for it. With a tone they take its color. */
  end?: ReactNode;
  /** "meter" for an amount that is not a task on its way: strength, use of a limit. */
  role?: "progressbar" | "meter";
}

const FILL: Readonly<Record<ProgressBarTone, string>> = {
  progress: "bg-progress",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
};

const WORDS: Readonly<Record<ProgressBarTone, string>> = {
  progress: "text-ink-muted",
  success: "text-success",
  warning: "text-warning",
  danger: "text-danger",
};

// A contrast theme takes both fills away, so the track gets a line and the fill a color of the system's own.
const TRACK = "h-1 overflow-hidden rounded-full bg-selected forced-colors:outline-1 forced-colors:outline-[CanvasText]";
const BAR = "h-full rounded-full forced-colors:bg-[Highlight]";
/** With reduced motion the whole bar is lit and faint: a still piece would read as an amount. */
const RUNNING = "w-1/3 animate-indeterminate motion-reduce:w-full motion-reduce:animate-none motion-reduce:opacity-50";

function percentOf(value: number, max: number): number {
  return max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
}

/** A thin bar for how far something is, or how much of something there is. */
export function ProgressBar({ label, value, max = 100, valueText, tone = "progress", start, end, role = "progressbar", className, ...rest }: ProgressBarProps) {
  const percent = value === undefined ? null : percentOf(value, max);
  return (
    <div className={cx("min-w-0", className)} {...rest}>
      {(start || end) && (
        <div className="mb-1.5 flex items-baseline justify-between gap-3 text-meta text-ink-muted tabular-nums">
          <span className="min-w-0 truncate">{start}</span>
          <span className={cx("shrink-0", WORDS[tone])}>{end}</span>
        </div>
      )}
      <div
        role={role}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value === undefined ? undefined : Math.min(max, Math.max(0, value))}
        aria-valuetext={valueText}
        className={TRACK}
      >
        {percent === null ? (
          <div className={cx(BAR, FILL[tone], RUNNING)} />
        ) : (
          // Its first bit is a round dot, not a sliver.
          <div className={cx(BAR, FILL[tone], "transition-[width] ease-linear", percent > 0 && "min-w-1")} style={{ width: `${percent}%` }} />
        )}
      </div>
    </div>
  );
}
