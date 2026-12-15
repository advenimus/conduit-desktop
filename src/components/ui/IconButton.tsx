import type { ComponentPropsWithRef } from "react";
import { COLOR_TRANSITION, cx } from "./cx";
import { IconSlot, type IconSource } from "./IconSlot";

export type IconButtonSize = "sm" | "md";

export interface IconButtonProps extends Omit<ComponentPropsWithRef<"button">, "children"> {
  icon: IconSource;
  /** Required: becomes aria-label and the native tooltip. Callers append a shortcut hint in parentheses. */
  label: string;
  size?: IconButtonSize;
  /** Sets aria-pressed and the pressed look. */
  pressed?: boolean;
  /**
   * "inherit" sets no text color, so the glyph takes its color from the CSS around it (the tab close, spec 3.4).
   * "primary" is the accent fill, for the one main action of a surface (the composer's Send).
   */
  tone?: "default" | "danger" | "inherit" | "primary";
  /** Tooltip while disabled, saying why. */
  disabledReason?: string;
}

/** Both sizes draw a 16px glyph: 24px for rows and tags, 28px for headers and toolbars. */
const BOX: Readonly<Record<IconButtonSize, string>> = {
  sm: "size-6",
  md: "size-toolbar",
};

export function IconButton({
  icon,
  label,
  size = "md",
  pressed,
  tone = "default",
  disabledReason,
  disabled,
  type = "button",
  className,
  ...rest
}: IconButtonProps) {
  const showPressed = pressed === true;
  const inherit = tone === "inherit";
  const primary = tone === "primary";
  return (
    <button
      type={type}
      data-cv-icon-button=""
      aria-label={label}
      title={disabled && disabledReason ? disabledReason : label}
      aria-pressed={pressed === undefined ? undefined : pressed}
      disabled={disabled}
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-md disabled:opacity-40",
        COLOR_TRANSITION,
        BOX[size],
        primary
          ? "bg-btn-primary text-white enabled:hover:bg-btn-primary-hover enabled:active:bg-btn-primary-hover"
          : showPressed
            ? cx("bg-toolbar-active", !inherit && "text-ink")
            : cx(!inherit && "text-ink-muted", "enabled:hover:bg-toolbar-hover enabled:active:bg-toolbar-active"),
        tone === "danger" && "enabled:hover:text-danger",
        tone === "default" && !showPressed && "enabled:hover:text-ink",
        className,
      )}
      {...rest}
    >
      <IconSlot icon={icon} size={16} />
    </button>
  );
}
