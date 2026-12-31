import type { ComponentPropsWithoutRef } from "react";
import { cx } from "@conduit/design-system";

/**
 * Keeps the room of a scroll bar free whether or not one shows. In a wide chat it is kept at both sides, so the column
 * stands in the middle; a narrow one needs the width.
 */
export const SCROLL_ROOM = "[scrollbar-gutter:stable] @min-[600px]/chat:[scrollbar-gutter:stable_both-edges]";

/**
 * What stands above, over or under the scrolling chat, in the chat's own column. It leaves the scroll bar's room free as
 * the chat does, so the message box, the cards and the text share one left and one right edge.
 */
export default function ChatColumn({ className, children, ...rest }: ComponentPropsWithoutRef<"div">) {
  return (
    <div className={cx("shrink-0 overflow-hidden px-6", SCROLL_ROOM, className)} {...rest}>
      <div className="mx-auto max-w-content">{children}</div>
    </div>
  );
}

/** Lets the chat fade out before the message box, whose edges are the column's too. The scroll bar stays whole. */
export function ChatFade() {
  return <div aria-hidden="true" className="pointer-events-none absolute right-(--scrollbar-width) bottom-0 left-0 h-4 bg-linear-to-t from-sheet to-transparent forced-colors:hidden" />;
}
