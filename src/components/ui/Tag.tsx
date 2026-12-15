import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";
import { IconSlot, type IconSource } from "./IconSlot";

export type TagTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface TagProps extends ComponentPropsWithRef<"span"> {
  tone?: TagTone;
  /** 12px, the one place a 12px icon is used besides chevrons. */
  icon?: IconSource;
}

// Each tone's text passes 4.5:1 on its own tint (spec 2.10 gates).
const TONE: Readonly<Record<TagTone, string>> = {
  neutral: "bg-hover text-ink-secondary",
  info: "bg-info-bg text-info",
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
};

/** A small label or status chip: 20px tall, 4px radius, 12px regular text on a subtle fill, no border. */
export function Tag({ tone = "neutral", icon, className, children, ...rest }: TagProps) {
  return (
    <span className={cx("inline-flex min-h-5 shrink-0 items-center gap-1 rounded px-1.5 text-meta", TONE[tone], className)} {...rest}>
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
  neutral: "bg-raised text-ink",
  warning: "bg-warning-bg text-warning",
};

/** A count bubble: at least 16px round, 12px regular text. */
export function CountBadge({ count, max, tone = "neutral", className, ...rest }: CountBadgeProps) {
  const text = max !== undefined && count > max ? `${max}+` : String(count);
  return (
    <span
      className={cx("inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-meta tabular-nums", COUNT_TONE[tone], className)}
      {...rest}
    >
      {text}
    </span>
  );
}
