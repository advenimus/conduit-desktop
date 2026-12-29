import type { ComponentPropsWithRef, ReactNode } from "react";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { CHECKED_FILL } from "../shared/surfaces";

export interface CheckboxProps extends Omit<ComponentPropsWithRef<"input">, "type" | "onChange" | "checked" | "children"> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** The label text. The harness finds the checkbox by the label that contains it (ui-forms.mjs setCheckbox). */
  children: ReactNode;
  description?: ReactNode;
}

type CheckboxBoxProps = Omit<ComponentPropsWithRef<"input">, "type" | "onChange" | "checked" | "children"> & {
  checked: boolean;
  onChange: (checked: boolean) => void;
};

const BOX = "peer size-4 shrink-0 appearance-none rounded border focus-ring-outside";
const OFF = "border-edge bg-input enabled:hover:border-ink-muted enabled:active:bg-selected";

/** The 16px box alone, for a label that is laid out elsewhere (a ListRow). It is one text line high, so it sits level with the words. */
export function CheckboxBox({ checked, onChange, ...rest }: CheckboxBoxProps) {
  return (
    <span className="relative inline-flex h-5 shrink-0 items-center">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className={cx(BOX, COLOR_TRANSITION, checked ? CHECKED_FILL : OFF)}
        {...rest}
      />
      {/* Drawn here and not taken from the icon set, so the mark has the same weight with every set. */}
      <svg
        aria-hidden="true"
        viewBox="0 0 14 14"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="pointer-events-none absolute inset-0 m-auto hidden size-3.5 text-white peer-checked:block forced-colors:text-[HighlightText]"
      >
        <path d="M3 7.25 5.75 10 11 4.25" />
      </svg>
    </span>
  );
}

/** <label> wrapping input[type=checkbox] and the text; the input draws the box. */
export function Checkbox({ checked, onChange, children, description, disabled, className, ...rest }: CheckboxProps) {
  return (
    <label className={cx("inline-flex items-start gap-2 text-body text-ink-secondary", disabled && "opacity-50", className)}>
      <CheckboxBox checked={checked} disabled={disabled} onChange={onChange} {...rest} />
      <span className="flex min-w-0 flex-col text-pretty">
        <span>{children}</span>
        {description && <span className="text-meta text-ink-muted">{description}</span>}
      </span>
    </label>
  );
}
