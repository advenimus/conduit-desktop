import type { ComponentPropsWithRef } from "react";
import { cx } from "./cx";
import { FIELD_COLORS } from "./TextInput";

export interface TextareaProps extends ComponentPropsWithRef<"textarea"> {
  invalid?: boolean;
}

export function Textarea({ invalid = false, className, ...rest }: TextareaProps) {
  return (
    <textarea
      aria-invalid={invalid || undefined}
      className={cx(
        "block w-full min-h-22 resize-y px-2 py-1 text-body",
        FIELD_COLORS,
        invalid ? "border-danger" : "border-input-border",
        className,
      )}
      {...rest}
    />
  );
}
