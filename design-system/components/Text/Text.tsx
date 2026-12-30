import type { ComponentPropsWithRef } from "react";
import { cx } from "../shared/cx";

/** A field's label: 12px medium, secondary. Kept as a class too, for labels that must stay their own element. */
export const FIELD_LABEL_CLASS = "block text-meta font-medium text-ink-secondary";

/** The one section label look: 12px semibold, muted, sentence case, never uppercase. */
export const SECTION_LABEL_CLASS = "text-meta font-semibold text-ink-muted";

/** A hint or description under a control: one muted 12px line. */
export const HINT_CLASS = "text-meta text-ink-muted";

/** Code inside running text: mono in a well, selectable. A wrapped piece keeps its round ends. */
export const INLINE_CODE_CLASS = "allow-select rounded bg-well box-decoration-clone px-1 py-0.5 font-mono text-ink";

export function FieldLabel({ className, ...rest }: ComponentPropsWithRef<"label">) {
  return <label className={cx("mb-1", FIELD_LABEL_CLASS, className)} {...rest} />;
}

export function Hint({ className, ...rest }: ComponentPropsWithRef<"p">) {
  return <p className={cx(HINT_CLASS, className)} {...rest} />;
}

export interface InlineCodeProps extends ComponentPropsWithRef<"code"> {
  /** "meta" is 12px, a step below 13px text, where code looks large. Without it the code is as big as the words around it. */
  size?: "inherit" | "meta";
}

export function InlineCode({ size = "inherit", className, ...rest }: InlineCodeProps) {
  return <code className={cx(INLINE_CODE_CLASS, size === "meta" && "text-meta", className)} {...rest} />;
}
