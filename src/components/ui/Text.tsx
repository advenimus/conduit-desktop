import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";

/** A field's label: 12/16, 600, secondary. Kept as a class too, for labels that must stay their own element. */
export const FIELD_LABEL_CLASS = "block text-meta font-semibold text-ink-secondary";

/** The one section label look: 12/16, 600, muted, sentence case, never uppercase. */
export const SECTION_LABEL_CLASS = "text-meta font-semibold text-ink-muted";

/** A hint or description under a control: one muted 12/16 line. */
export const HINT_CLASS = "text-meta text-ink-muted";

/** Code inside running text: mono on the code fill, selectable. */
export const INLINE_CODE_CLASS = "allow-select rounded bg-code px-1 py-0.5 font-mono text-ink-secondary";

export function FieldLabel({ className, ...rest }: ComponentPropsWithRef<"label">) {
  return <label className={cx("mb-1", FIELD_LABEL_CLASS, className)} {...rest} />;
}

export function Hint({ className, ...rest }: ComponentPropsWithRef<"p">) {
  return <p className={cx(HINT_CLASS, className)} {...rest} />;
}

export function InlineCode({ className, ...rest }: ComponentPropsWithRef<"code">) {
  return <code className={cx(INLINE_CODE_CLASS, className)} {...rest} />;
}
