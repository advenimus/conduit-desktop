import type { ComponentPropsWithRef } from "react";
import { cx } from "@conduit/design-system";

/**
 * The one line over a session's screen. Every state of it is as high as the next: a terminal under a bar that
 * grew would lose a row, and the program in it would hear of a new size.
 */
export default function SessionBar({ className, ...rest }: ComponentPropsWithRef<"div">) {
  return <div className={cx("@container flex h-part-title w-full shrink-0 items-center gap-2 border-b border-hairline bg-sheet px-3 text-meta", className)} {...rest} />;
}
