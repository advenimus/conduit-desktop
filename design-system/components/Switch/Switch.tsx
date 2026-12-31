import type { ComponentPropsWithRef } from "react";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { CHECKED_FILL } from "../shared/surfaces";

export interface SwitchProps extends Omit<ComponentPropsWithRef<"button">, "onChange" | "children"> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Accessible name when no <label htmlFor> points at the switch. */
  label?: string;
}

const OFF = "border-edge bg-input enabled:hover:bg-well enabled:active:bg-selected";

/**
 * A single <button role="switch">, so a toggle row can hold it as a direct child. Off is a hollow track with a
 * small dot, on a filled track with a large one: they differ without color.
 */
export function Switch({ checked, onChange, label, disabled, className, type = "button", ...rest }: SwitchProps) {
  return (
    <button
      type={type}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border focus-ring-outside disabled:opacity-50",
        COLOR_TRANSITION,
        checked ? CHECKED_FILL : OFF,
        className,
      )}
      {...rest}
    >
      <span
        aria-hidden="true"
        className={cx(
          "ml-0.5 size-3.5 rounded-full transition-transform",
          // Off shrinks the 14px dot to 10px by scale, so its size and its place move together.
          checked
            ? "translate-x-4 bg-white shadow-raised forced-colors:bg-[HighlightText]"
            : "translate-x-0 scale-[calc(10/14)] bg-ink-muted forced-colors:bg-[CanvasText]",
        )}
      />
    </button>
  );
}
