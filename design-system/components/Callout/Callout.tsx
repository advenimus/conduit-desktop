import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "../shared/cx";
import { IconButton } from "../IconButton/IconButton";
import { IconSlot, type IconSource } from "../shared/IconSlot";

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
  /** For a notice as wide as a page: the actions stand on the right, level with the words. In a narrow pane they go under the words. */
  wide?: boolean;
  /** With `wide`: what the notice is about, on a sheet under it, such as a few ListRow. */
  details?: ReactNode;
  /** Adds a small close button at the top right (trial promotion, admin onboarding). */
  onDismiss?: () => void;
  dismissLabel?: string;
}

interface WideProps extends ComponentPropsWithRef<"div"> {
  glyph: ReactNode;
  words: ReactNode;
  actions: ReactNode;
  dismiss: ReactNode;
  details: ReactNode;
  fill: string;
  /** Around the notice and around its sheet, so where they meet the two lines are one. */
  line: string;
}

const TONE: Readonly<Record<CalloutTone, { fill: string; line: string; icon: string; glyph: IconSource }>> = {
  neutral: { fill: "bg-hover", line: "border-line", icon: "text-ink-muted", glyph: "infoCircle" },
  info: { fill: "bg-info-bg", line: "border-info-border", icon: "text-info", glyph: "infoCircle" },
  warning: { fill: "bg-waiting", line: "border-waiting-line", icon: "text-warning", glyph: "alertTriangle" },
  danger: { fill: "bg-danger-bg", line: "border-danger-border", icon: "text-danger", glyph: "alertCircle" },
  success: { fill: "bg-success-bg", line: "border-success-border", icon: "text-success", glyph: "circleCheck" },
};

function WideCallout({ glyph, words, actions, dismiss, details, fill, line, className, ...rest }: WideProps) {
  return (
    <div className={cx("@container rounded-lg border", fill, line, className)} {...rest}>
      <div className="flex items-start gap-3 py-2.5 pr-3 pl-3.5 @md:items-center">
        {glyph}
        <div className="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-2 text-body @md:flex-row @md:items-center">
          <div className="min-w-0 flex-1 wrap-break-word">{words}</div>
          {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
        </div>
        {dismiss}
      </div>
      {details && <div className={cx("-mx-px -mb-px rounded-lg border bg-sheet p-1 shadow-raised [--row-surface:var(--c-sheet)]", line)}>{details}</div>}
    </div>
  );
}

interface Box {
  frame: string;
  /** The drawing has empty space inside its own box, so the side it sits on takes 2px less. */
  start: string;
  startIcon: string;
  glyph: string;
  /** Centers the close button on the first line without making the box taller. */
  dismiss: string;
  /** Between the actions. In the vault sidebar two buttons just fit beside each other. */
  actionGap: string;
}

const BOX: Readonly<Record<"sm" | "md", Box>> = {
  sm: { frame: "gap-2 py-2 pr-2.5 text-meta", start: "pl-2.5", startIcon: "pl-2", glyph: "", dismiss: "-my-1 -mr-1", actionGap: "gap-1.5" },
  md: { frame: "gap-2.5 py-2.5 pr-3 text-body", start: "pl-3", startIcon: "pl-2.5", glyph: "mt-0.5", dismiss: "-my-0.5 -mr-1", actionGap: "gap-2" },
};

/** A tinted notice for something that needs action, not for tips. `plain` is its one-line, unboxed form, `wide` the one for a page. A danger callout's text is <p data-cv-error>, which the harness reads. */
export function Callout({
  tone = "info",
  title,
  icon,
  actions,
  size = "md",
  plain = false,
  wide = false,
  details,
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
  const box = BOX[size];
  const glyphPlace = plain ? undefined : wide ? "mt-0.5 @md:mt-0" : box.glyph;
  const glyph = icon !== null && <IconSlot icon={icon ?? style.glyph} className={cx("shrink-0", glyphPlace, style.icon)} />;
  const dismiss = onDismiss && <IconButton size="sm" icon="close" label={dismissLabel} onClick={onDismiss} className={plain ? "-mr-1.5" : box.dismiss} />;
  const words = (
    <>
      {title && <p className="font-semibold text-ink">{title}</p>}
      {text}
    </>
  );
  if (wide) {
    return <WideCallout glyph={glyph} words={words} actions={actions} dismiss={dismiss} details={details} fill={style.fill} line={style.line} className={className} {...rest} />;
  }
  if (plain) {
    return (
      <div className={cx("flex min-h-7 items-center gap-2", size === "sm" ? "text-meta" : "text-body", className)} {...rest}>
        {glyph}
        <div className="min-w-0 flex-1 wrap-break-word">{words}</div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        {dismiss}
      </div>
    );
  }
  return (
    <div className={cx("flex rounded-lg border", box.frame, glyph ? box.startIcon : box.start, style.fill, style.line, className)} {...rest}>
      {glyph}
      <div className="min-w-0 flex-1 wrap-break-word">
        {words}
        {actions && <div className={cx("mt-2 flex flex-wrap", box.actionGap)}>{actions}</div>}
      </div>
      {dismiss}
    </div>
  );
}
