import type { ComponentPropsWithRef, ComponentPropsWithoutRef, UIEvent } from "react";
import { cx } from "../shared/cx";

export interface ScrollAreaProps extends ComponentPropsWithRef<"div"> {
  /**
   * The space around what scrolls. "text" (12px) keeps the edges of a search field or a title over it, for cards and
   * trays. "rows" (4px) puts what ListRows start with there instead.
   */
  inset?: "text" | "rows";
  /** Props for the line, such as a data-cv-* hook. */
  lineProps?: Omit<ComponentPropsWithoutRef<"div">, "children" | "className"> & { [hook: `data-${string}`]: string | undefined };
}

// The scroll bar's 8px stay free also without one, so nothing moves when a list grows. They count as space on the right.
const INSET = { text: "pr-1 pb-3 pl-3", rows: "pb-2 pl-1" } as const;

/** What scrolls in a side pane, in the room that is left. Rows that went up end at a line, not in the air. */
export function ScrollArea({ inset = "text", lineProps, onScroll, className, ...rest }: ScrollAreaProps) {
  const scrolled = (e: UIEvent<HTMLDivElement>) => {
    // On the element and not in state: no row is drawn again for a line.
    e.currentTarget.toggleAttribute("data-scrolled", e.currentTarget.scrollTop > 0);
    onScroll?.(e);
  };
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div onScroll={scrolled} className={cx("peer min-h-0 flex-1 overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]", INSET[inset], className)} {...rest} />
      <div {...lineProps} aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px bg-hairline opacity-0 peer-data-scrolled:opacity-100" />
    </div>
  );
}
