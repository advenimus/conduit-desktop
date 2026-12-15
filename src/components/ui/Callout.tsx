import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";
import { IconButton } from "./IconButton";
import { IconSlot, type IconSource } from "./IconSlot";

export type CalloutTone = "info" | "warning" | "danger" | "success";

export interface CalloutProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  tone?: CalloutTone;
  title?: ReactNode;
  /** Replaces the tone's glyph; null shows no icon. */
  icon?: IconSource | null;
  /** A row of Button size="sm". */
  actions?: ReactNode;
  size?: "sm" | "md";
  /** Adds a small close button at the top right (trial promotion, admin onboarding, spec 3.5). */
  onDismiss?: () => void;
  dismissLabel?: string;
}

const TONE: Readonly<Record<CalloutTone, { box: string; icon: string; glyph: IconSource }>> = {
  info: { box: "bg-info-bg border-info-border", icon: "text-info", glyph: "infoCircle" },
  warning: { box: "bg-warning-bg border-warning-border", icon: "text-warning", glyph: "alertTriangle" },
  danger: { box: "bg-danger-bg border-danger-border", icon: "text-danger", glyph: "alertCircle" },
  success: { box: "bg-success-bg border-success-border", icon: "text-success", glyph: "circleCheck" },
};

/** A tinted notice for something that needs action, not for tips (spec 4.13). A danger callout's text is <p data-cv-error>, which the harness reads (B8). */
export function Callout({
  tone = "info",
  title,
  icon,
  actions,
  size = "md",
  onDismiss,
  dismissLabel = "Dismiss",
  className,
  children,
  ...rest
}: CalloutProps) {
  const style = TONE[tone];
  return (
    <div className={cx("flex gap-2 rounded-lg border", size === "sm" ? "p-2 text-meta" : "p-3 text-body", style.box, className)} {...rest}>
      {icon !== null && <IconSlot icon={icon ?? style.glyph} className={cx("shrink-0", size === "sm" ? "mt-0" : "mt-0.5", style.icon)} />}
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold text-ink">{title}</p>}
        {children != null &&
          (tone === "danger" ? (
            <p data-cv-error="" className="text-ink-secondary">
              {children}
            </p>
          ) : (
            <div className="text-ink-secondary">{children}</div>
          ))}
        {actions && <div className="mt-2 flex gap-2">{actions}</div>}
      </div>
      {onDismiss && <IconButton size="sm" icon="close" label={dismissLabel} onClick={onDismiss} className="-my-1 -mr-1" />}
    </div>
  );
}
