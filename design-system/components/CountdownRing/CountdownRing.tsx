import type { ComponentPropsWithRef } from "react";
import { cx } from "../shared/cx";

export interface CountdownRingProps extends Omit<ComponentPropsWithRef<"span">, "children" | "role"> {
  /** What runs out, for screen readers: "Time left for this code". */
  label: string;
  /** Seconds left. The screen counts them down. */
  remaining: number;
  /** Seconds of a full ring. */
  period: number;
  /** Shows the seconds beside the ring. Without it only a screen reader gets them. */
  showSeconds?: boolean;
}

const SIZE = 16;
const STROKE = 2;
const CENTER = SIZE / 2;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const LOW_SECONDS = 5;

const CIRCLE = { cx: CENTER, cy: CENTER, r: RADIUS, fill: "none", stroke: "currentColor", strokeWidth: STROKE } as const;

function shareOf(remaining: number, period: number): number {
  return period > 0 ? Math.min(1, Math.max(0, remaining / period)) : 0;
}

/** A small ring that empties while something short runs out, red for its last seconds. */
export function CountdownRing({ label, remaining, period, showSeconds = false, className, ...rest }: CountdownRingProps) {
  const share = shareOf(remaining, period);
  const low = remaining <= LOW_SECONDS;
  return (
    <span role="timer" aria-label={label} className={cx("relative inline-flex shrink-0 items-center gap-1", className)} {...rest}>
      {/* Drawn here and not an icon, so it is the same in every icon set. */}
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true" className="shrink-0">
        {/* A contrast theme's grays are as strong as the arc, so there the arc stands alone. */}
        <circle {...CIRCLE} className="text-hairline forced-colors:text-transparent" />
        {/* The round end of an empty arc would still be a dot. */}
        {share > 0 && (
          <circle
            {...CIRCLE}
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - share)}
            transform={`rotate(-90 ${CENTER} ${CENTER})`}
            className={cx("transition-[stroke-dashoffset] ease-linear forced-colors:text-[Highlight]", low ? "text-danger" : "text-ink-secondary")}
          />
        )}
      </svg>
      <span className={showSeconds ? cx("font-sans text-meta tabular-nums", low ? "text-danger" : "text-ink-muted") : "sr-only"}>{remaining}s</span>
    </span>
  );
}
