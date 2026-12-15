import type { ReactNode } from "react";
import { cx } from "../ui";

/** A field label of the entry page: the left column of a detail row. */
export function DetailLabel({ children }: { children: ReactNode }) {
  return <span className="block w-28 shrink-0 text-body text-ink-muted">{children}</span>;
}

/** One label and value line of the entry page; `mono` for machine values (hosts, usernames, codes). */
export function DetailRow({ label, value, actions, mono = false }: { label: string; value: ReactNode; actions?: ReactNode; mono?: boolean }) {
  return (
    <div className="flex min-h-8 items-start gap-3 py-1.5">
      <DetailLabel>{label}</DetailLabel>
      <div className={cx("min-w-0 flex-1 break-words text-body text-ink allow-select", mono && "font-mono")}>{value}</div>
      {actions && <div className="-my-0.5 flex shrink-0 items-center gap-0.5">{actions}</div>}
    </div>
  );
}

export function TotpCountdown({ remaining, period }: { remaining: number; period: number }) {
  const size = 14;
  const strokeWidth = 2;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const fraction = remaining / period;
  const dashOffset = circumference * (1 - fraction);
  const isLow = remaining <= 5;

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="flex-shrink-0">
      <circle
        cx={size / 2} cy={size / 2} r={radius}
        fill="none" stroke="currentColor" strokeWidth={strokeWidth}
        className="text-divider"
      />
      <circle
        cx={size / 2} cy={size / 2} r={radius}
        fill="none" strokeWidth={strokeWidth}
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
        strokeLinecap="round"
        className={`transition-[stroke-dashoffset] duration-1000 ease-linear ${isLow ? "text-danger" : "text-ink-secondary"}`}
        stroke="currentColor"
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
  );
}
