import type { ComponentPropsWithRef } from "react";
import { cx } from "@conduit/design-system";

interface PaneHeaderProps extends ComponentPropsWithRef<"div"> {
  /** The leftmost pane's header also makes room for the macOS window buttons. */
  leadsWindow?: boolean;
}

/** A side pane's top row: level with the tab bars, on the same bar color, and part of the window's title bar. */
export default function PaneHeader({ leadsWindow, className, ...rest }: PaneHeaderProps) {
  return (
    <div
      data-cv-pane-header=""
      data-cv-titlebar=""
      data-cv-window-lead={leadsWindow ? "" : undefined}
      className={cx("flex h-tabstrip shrink-0 items-center gap-0.5 px-1", className)}
      {...rest}
    />
  );
}
