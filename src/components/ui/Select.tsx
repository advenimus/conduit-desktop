import type { ComponentPropsWithRef } from "react";
import { ChevronDownIcon } from "../../lib/icons";
import { cx } from "./cx";

export type SelectWidth = "full" | "sm" | "md" | "lg" | "filter";

export interface SelectProps extends ComponentPropsWithRef<"select"> {
  /**
   * "full" fills its container; sm (160), md (208, a settings row) and lg (224) keep a fixed width and do not shrink;
   * "filter" is 160 in a row of filters and shrinks with the others when the row is short of room.
   */
  width?: SelectWidth;
  wrapperClassName?: string;
}

const WIDTH: Readonly<Record<SelectWidth, string>> = {
  full: "w-full",
  sm: "w-40 shrink-0",
  md: "w-52 shrink-0",
  lg: "w-56 shrink-0",
  filter: "min-w-0 flex-[0_1_10rem]",
};

/** A native select; its popup follows color-scheme (base.css). */
export function Select({ width = "full", className, wrapperClassName, children, ...rest }: SelectProps) {
  return (
    <span className={cx("relative block", WIDTH[width], wrapperClassName)}>
      <select
        className={cx(
          "h-control w-full appearance-none rounded-md border border-input-border bg-input pl-2 pr-7 text-body text-ink disabled:opacity-40",
          className,
        )}
        {...rest}
      >
        {children}
      </select>
      <ChevronDownIcon size={16} className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted" />
    </span>
  );
}
