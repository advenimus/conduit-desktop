import type { ComponentPropsWithRef } from "react";
import { cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";

export type TagTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface TagProps extends ComponentPropsWithRef<"span"> {
  tone?: TagTone;
  /** 12px, the one place a 12px icon is used besides chevrons. */
  icon?: IconSource;
}

// The pale tints hardly show on white, so a tone brings its line with it. Each tone's text passes 4.5:1 on its own tint.
const TONE: Readonly<Record<TagTone, string>> = {
  neutral: "border-transparent bg-hover text-ink-secondary",
  info: "border-info-border bg-info-bg text-info",
  success: "border-success-border bg-success-bg text-success",
  warning: "border-waiting-line bg-waiting text-warning",
  danger: "border-danger-border bg-danger-bg text-danger",
};

/** A small label or status chip: 20px tall, 12px medium text. Longer than the line it stands on, it wraps. */
export function Tag({ tone = "neutral", icon, className, children, ...rest }: TagProps) {
  return (
    <span
      className={cx(
        "inline-flex min-h-5 max-w-full shrink-0 items-center gap-1 rounded border pr-1.5 text-meta font-medium wrap-anywhere",
        icon ? "pl-1" : "pl-1.5",
        TONE[tone],
        className,
      )}
      {...rest}
    >
      {icon && <IconSlot icon={icon} size={12} compact className="shrink-0" />}
      {children}
    </span>
  );
}

export type CountBadgeTone = "neutral" | "warning";

export interface CountBadgeProps extends Omit<ComponentPropsWithRef<"span">, "children"> {
  count: number;
  /** Larger counts show as "{max}+". */
  max?: number;
  /** Neutral by default; warning for what waits on the user, like Needs you. Never the accent. */
  tone?: CountBadgeTone;
}

// Opaque fills: the badge can sit over an icon.
const COUNT_TONE: Readonly<Record<CountBadgeTone, string>> = {
  neutral: "border-transparent bg-raised text-ink",
  warning: "border-waiting-line bg-waiting text-warning",
};

/** A count bubble: at least 16px round, 12px medium text. */
export function CountBadge({ count, max, tone = "neutral", className, ...rest }: CountBadgeProps) {
  const text = max !== undefined && count > max ? `${max}+` : String(count);
  return (
    <span
      className={cx("inline-flex h-4 min-w-4 items-center justify-center rounded-full border px-0.75 text-meta font-medium tabular-nums", COUNT_TONE[tone], className)}
      {...rest}
    >
      {text}
    </span>
  );
}
