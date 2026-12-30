import type { ComponentPropsWithRef } from "react";
import { cx } from "../shared/cx";
import { SHEET } from "../shared/surfaces";
import type { SheetInset } from "../TrayCard/TrayCard";

export interface CardProps extends ComponentPropsWithRef<"div"> {
  /** The space inside: "text" (16px) for words, "rows" (4px) for ListRow or a narrow pane, "none" for content with its own. */
  inset?: SheetInset;
}

const INSET: Readonly<Record<SheetInset, string>> = { text: "p-4", rows: "p-1", none: "overflow-clip" };

/** A sheet of its own: a thin line, 10px corners. */
export function Card({ inset = "text", className, ...rest }: CardProps) {
  return <div className={cx(SHEET, "rounded-lg [--row-surface:var(--c-sheet)]", INSET[inset], className)} {...rest} />;
}
