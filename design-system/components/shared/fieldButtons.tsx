import { Fragment, type ReactNode } from "react";
import { cx } from "./cx";

/** What a field's `trailing` holds when it is a list. A list of one is one action, like a drawing or a button given alone. */
export function asButtons(trailing: ReactNode): readonly ReactNode[] {
  return Array.isArray(trailing) ? (trailing as readonly ReactNode[]).filter(Boolean) : [];
}

/** Small buttons in a row inside a field's edge. The field says where they stand and keeps that room free of words. */
export function FieldButtons({ buttons, className }: { buttons: readonly ReactNode[]; className: string }) {
  return (
    <span className={cx("absolute flex items-center gap-0.5", className)}>
      {buttons.map((button, at) => (
        <Fragment key={at}>{button}</Fragment>
      ))}
    </span>
  );
}
