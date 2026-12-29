import type { ComponentPropsWithRef, MouseEvent } from "react";
import { cx } from "@conduit/design-system";

function tellWhenCut({ currentTarget: el }: MouseEvent<HTMLElement>): void {
  if (el.scrollWidth > el.clientWidth) el.title = (el.textContent ?? "").trim();
  else el.removeAttribute("title");
}

/** Words on one line. Where they do not fit they end in dots, and only then a tooltip says them whole. */
export default function CutText({ className, ...rest }: ComponentPropsWithRef<"span">) {
  return <span className={cx("truncate", className)} onMouseEnter={tellWhenCut} {...rest} />;
}
