import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";
import { IconButton } from "./IconButton";
import { IconSlot, type IconSource } from "./IconSlot";

export type CalloutTone = "neutral" | "info" | "warning" | "danger" | "success";

export interface CalloutProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  tone?: CalloutTone;
  title?: ReactNode;
  /** Replaces the tone's glyph; null shows no icon. */
  icon?: IconSource | null;
  /** A row of Button size="sm". */
  actions?: ReactNode;
  size?: "sm" | "md";
  /** One unboxed line: the tone's icon, the text and the actions inline. For a notice inside a list or a form. */
  plain?: boolean;
  /** Adds a small close button at the top right (trial promotion, admin onboarding, spec 3.5). */
  onDismiss?: () => void;
  dismissLabel?: string;
}

const TONE: Readonly<Record<CalloutTone, { box: string; icon: string; glyph: IconSource }>> = {
  neutral: { box: "bg-overlay border-card-border", icon: "text-ink-muted", glyph: "infoCircle" },
  info: { box: "bg-info-fill border-info-border", icon: "text-info", glyph: "infoCircle" },
  warning: { box: "bg-warning-fill border-warning-border", icon: "text-warning", glyph: "alertTriangle" },
  danger: { box: "bg-danger-fill border-danger-border", icon: "text-danger", glyph: "alertCircle" },
  success: { box: "bg-success-fill border-success-border", icon: "text-success", glyph: "circleCheck" },
};

/** A tinted notice for something that needs action, not for tips (spec 4.13); `plain` is its one-line, unboxed form. A danger callout's text is <p data-cv-error>, which the harness reads (B8). */
export function Callout({
  tone = "info",
  title,
  icon,
  actions,
  size = "md",
  plain = false,
  onDismiss,
  dismissLabel = "Dismiss",
  className,
  children,
  ...rest
}: CalloutProps) {
  const style = TONE[tone];
  const text =
    children == null ? null : tone === "danger" ? (
      <p data-cv-error="" className="text-ink-secondary">
        {children}
      </p>
    ) : (
      <div className="text-ink-secondary">{children}</div>
    );
  const glyph = icon !== null && <IconSlot icon={icon ?? style.glyph} className={cx("shrink-0", !plain && size === "md" && "mt-0.5", style.icon)} />;
  const dismiss = onDismiss && <IconButton size="sm" icon="close" label={dismissLabel} onClick={onDismiss} className={plain ? undefined : "-my-1 -mr-1"} />;
  if (plain) {
    return (
      <div className={cx("flex min-h-7 items-center gap-2", size === "sm" ? "text-meta" : "text-body", className)} {...rest}>
        {glyph}
        <div className="min-w-0 flex-1">
          {title && <p className="font-semibold text-ink">{title}</p>}
          {text}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        {dismiss}
      </div>
    );
  }
  return (
    <div className={cx("flex gap-2 rounded-lg border", size === "sm" ? "p-2 text-meta" : "p-3 text-body", style.box, className)} {...rest}>
      {glyph}
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold text-ink">{title}</p>}
        {text}
        {actions && <div className="mt-2 flex gap-2">{actions}</div>}
      </div>
      {dismiss}
    </div>
  );
}
