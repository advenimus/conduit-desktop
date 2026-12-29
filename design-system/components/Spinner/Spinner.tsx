import type { ComponentPropsWithRef } from "react";
import { LoaderIcon } from "../../icons";
import { cx } from "../shared/cx";

export interface SpinnerProps extends Omit<ComponentPropsWithRef<"span">, "children"> {
  size?: 12 | 16 | 24;
  /** Accessible name; the spinner is decorative without one. */
  label?: string;
  /** Visible text next to the icon. The live tests read busy texts such as "Loading...". */
  text?: string;
  /** 12px words, beside other small text. Without it they are as large as the text around them. */
  small?: boolean;
}

/** One <span> root, so ref, className and data-* hooks land on the same element with or without text. Never role="status": that role belongs to banners only. */
export function Spinner({ size = 16, label, text, small = false, className, ...rest }: SpinnerProps) {
  return (
    <span className={cx("inline-flex items-center", text && "gap-1.5", small && "text-meta", className)} {...rest}>
      {/* Turning the svg itself repaints the page on every frame. */}
      <span className="inline-flex shrink-0 animate-spin motion-reduce:animate-none">
        <LoaderIcon size={size} compact={size === 12} title={label} />
      </span>
      {text}
    </span>
  );
}
