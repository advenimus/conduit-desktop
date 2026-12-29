import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "../shared/cx";

export interface PageHeaderProps extends Omit<ComponentPropsWithRef<"div">, "title"> {
  title: ReactNode;
  /** "page" (24px) for a page of the app, "entry" (22px) for the page of one entry. */
  kind?: "page" | "entry";
  /** The large EntryChip of the entry or the folder the page is about. It stands before both lines. */
  leading?: ReactNode;
  /** One muted line under the title: counts, a place, a time. */
  meta?: ReactNode;
  /** Buttons on the right, level with the title. Under it when the page is narrow. */
  actions?: ReactNode;
}

// The actions' box is as tall as the title's line, so a button of any height sits centered on the title.
const KIND = {
  page: { title: "text-page", actions: "h-(--c-text-page-lh)" },
  entry: { title: "text-title", actions: "h-(--c-text-title-lh)" },
} as const;

/** A name alone stands in the middle of the chip, and so do the actions. */
const CHIP_HEIGHT = { words: "min-h-11", actions: "h-11" } as const;

/** Of an icon button the drawing, not the empty space around it, stands on the page's edge. */
const ICON_AT_END = "[&>:last-child:is([data-cv-icon-button],:has(>[data-cv-icon-button]:last-child))]:-mr-1.5";

/** Under 420px of its own width the actions would leave a name no room, so they go below it, from the same left edge. */
const BELOW = {
  header: "@max-[420px]/page-header:flex-col @max-[420px]/page-header:items-stretch @max-[420px]/page-header:gap-3",
  actions:
    "@max-[420px]/page-header:h-auto @max-[420px]/page-header:flex-wrap @max-[420px]/page-header:[&>:first-child:is([data-cv-icon-button],:has(>[data-cv-icon-button]:first-child))]:-ml-1.5",
} as const;

/** A page's title, one meta line and its actions. */
export function PageHeader({ title, kind = "page", leading, meta, actions, className, ...rest }: PageHeaderProps) {
  const chip = leading != null;
  const twoLines = meta != null;
  return (
    <div className={cx("@container/page-header", className)} {...rest}>
      <div className={cx("flex items-start gap-4", BELOW.header)}>
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {leading}
          <div className={cx("min-w-0 flex-1", chip && "flex flex-col justify-center", chip && CHIP_HEIGHT.words)}>
            <h1 className={cx("truncate font-semibold text-ink", KIND[kind].title)}>{title}</h1>
            {twoLines && <p className={cx("text-meta wrap-anywhere text-ink-muted tabular-nums", !chip && "mt-0.5")}>{meta}</p>}
          </div>
        </div>
        {actions != null && (
          <div className={cx("flex shrink-0 items-center gap-2", chip && !twoLines ? CHIP_HEIGHT.actions : KIND[kind].actions, ICON_AT_END, BELOW.actions)}>{actions}</div>
        )}
      </div>
    </div>
  );
}
