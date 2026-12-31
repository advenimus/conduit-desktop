import type { ComponentPropsWithRef, ReactNode } from "react";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";

export type BannerTone = "info" | "warn" | "lock";

export type BannerInset = "window" | "page";

export interface BannerAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** A filled primary button; the others are secondary. */
  primary?: boolean;
}

export interface BannerProps extends ComponentPropsWithRef<"div"> {
  tone?: BannerTone;
  icon?: IconSource;
  actions?: ReadonlyArray<BannerAction>;
  /** False leaves out role="status": the offline banners have none today, and the harness reads only status banners. */
  status?: boolean;
  /** "center" centers the icon, text and actions as one group, the text not growing (the offline banners). */
  align?: "start" | "center";
  /** "page" for a banner inside a page: it starts and ends on the page's edges, and actions that do not fit start under the words. */
  inset?: BannerInset;
  /** Adds a small close button after the actions. The screen decides for how long the banner stays away. */
  onDismiss?: () => void;
  dismissLabel?: string;
  children: ReactNode;
}

// The line under the banner is drawn inside it, so it adds nothing to the height.
const QUIET = "bg-tray shadow-[inset_0_-1px_0_var(--c-hairline)]";

const TONE: Readonly<Record<BannerTone, { box: string; icon: string; glyph: IconSource }>> = {
  info: { box: QUIET, icon: "text-info", glyph: "infoCircle" },
  warn: { box: "bg-waiting shadow-[inset_0_-1px_0_var(--c-waiting-line)]", icon: "text-warning", glyph: "alertTriangle" },
  lock: { box: QUIET, icon: "text-ink-muted", glyph: "lock" },
};

interface Layout {
  box: string;
  icon: string;
  /** The room the words ask for, or less when they need less. Actions that leave them less go on a line of their own. */
  words: string;
  actions: string;
  dismiss: string;
}

// 5px around the row and 3px around the words make 8px over the words, and one line of them 36px high.
const ROW = "flex min-h-(--c-banner-h) items-center py-1.25 text-body text-ink";
const WORDS = "min-w-0 py-0.75 wrap-break-word";

const LAYOUT: Readonly<Record<BannerInset, Layout>> = {
  // At the window's right edge, also on a line of their own: there they stand under the buttons of the banner above.
  window: { box: "pr-2", icon: "pl-3 pr-2", words: "basis-[calc-size(max-content,min(size,15rem))]", actions: "ml-auto min-w-0 flex-wrap justify-end pl-2", dismiss: "" },
  // 24px from the page's edge, or 16px where the page's @container is under 576px, as the pages set their own content.
  // The drawing hangs in the padding, so actions that wrap start where the words start.
  page: {
    box: "shrink-0 gap-x-2 pr-4 pl-10 @xl:pr-6 @xl:pl-12",
    icon: "-ml-6",
    words: "basis-[calc-size(max-content,min(size,10rem))]",
    actions: "min-w-0 flex-wrap",
    // Its X, not its box, ends on the page's edge.
    dismiss: "-mr-1",
  },
};

/**
 * The banner row of the sync and offline banners. It keeps role="status", the text in span.flex-1 with
 * data-cv-banner-text, and its actions as <button>s with their exact labels.
 */
export function Banner({
  tone = "info",
  icon,
  actions,
  status = true,
  align = "start",
  inset = "window",
  onDismiss,
  dismissLabel = "Dismiss",
  className,
  children,
  ...rest
}: BannerProps) {
  const style = TONE[tone];
  const layout = LAYOUT[inset];
  const centered = align === "center";
  const hasActions = actions !== undefined && actions.length > 0;
  return (
    <div
      role={status ? "status" : undefined}
      className={cx(ROW, centered && "justify-center", hasActions && !centered && "flex-wrap gap-y-1", layout.box, style.box, className)}
      {...rest}
    >
      <span className={cx("flex shrink-0 items-center", layout.icon)}>
        <IconSlot icon={icon ?? style.glyph} className={style.icon} />
      </span>
      <span data-cv-banner-text="" className={cx(WORDS, !centered && cx("flex-1", layout.words))}>
        {children}
      </span>
      {(hasActions || onDismiss) && (
        <span className={cx("flex items-center gap-2", centered ? "ml-2 shrink-0" : layout.actions)}>
          {actions?.map((action) => (
            <Button key={action.label} size="sm" variant={action.primary ? "primary" : "secondary"} className="shrink-0" disabled={action.disabled} onClick={action.onClick}>
              {action.label}
            </Button>
          ))}
          {onDismiss && <IconButton size="sm" icon="close" label={dismissLabel} onClick={onDismiss} className={layout.dismiss} />}
        </span>
      )}
    </div>
  );
}
