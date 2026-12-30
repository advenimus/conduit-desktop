import type { ComponentPropsWithRef } from "react";
import { cx } from "../shared/cx";

export type SessionBarProps = ComponentPropsWithRef<"div">;

/**
 * The one line over a session's screen. Every state of it is as high as the next: a terminal under a bar that
 * grew would lose a row, and the program in it would hear of a new size.
 */
export function SessionBar({ className, ...rest }: SessionBarProps) {
  return <div className={cx("@container flex h-part-title w-full shrink-0 items-center gap-2 border-b border-hairline bg-sheet px-3 text-meta", className)} {...rest} />;
}
