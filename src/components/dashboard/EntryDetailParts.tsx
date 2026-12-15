import type { ReactNode } from "react";
import { cx } from "../ui";

/** A field label of the entry page, over its value. */
export function DetailLabel({ children }: { children: ReactNode }) {
  return <span className="block text-meta text-ink-muted">{children}</span>;
}

/** One label over its value on the entry page; `mono` for machine values (hosts, usernames, codes). Actions sit on the right. */
export function DetailRow({ label, value, actions, mono = false }: { label: string; value: ReactNode; actions?: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-center gap-3 py-2" data-cv-detail-row="">
      <div className="min-w-0 flex-1">
        <DetailLabel>{label}</DetailLabel>
        <div className={cx("break-words text-body text-ink allow-select", mono && "font-mono")}>{value}</div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-0.5">{actions}</div>}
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
