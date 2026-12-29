import type { ComponentPropsWithRef } from "react";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { PLATE, SELECTED_OUTLINE } from "../shared/surfaces";

export type IconButtonSize = "sm" | "md";
export type IconButtonTone = "default" | "danger" | "success" | "favorite" | "inherit" | "primary" | "secondary";

export interface IconButtonProps extends Omit<ComponentPropsWithRef<"button">, "children"> {
  icon: IconSource;
  /** Required: becomes aria-label and the native tooltip. Callers append a shortcut hint in parentheses. */
  label: string;
  size?: IconButtonSize;
  /** Sets aria-pressed and the pressed look. */
  pressed?: boolean;
  /**
   * "inherit" sets no text color, so the glyph takes its color from the CSS around it (the tab close), at the same moment as the words beside it.
   * "success" is the moment after it worked, with a check as the icon: the copy that just happened.
   * "favorite" is a favorite that is on, with the filled star as the icon.
   * "primary" is the key color's fill, for the one main action of a surface (the composer's Send).
   * "secondary" is the plain Button's box around the drawing, for an action that needs a shape without being the main one.
   */
  tone?: IconButtonTone;
  /** Tooltip while disabled, saying why. */
  disabledReason?: string;
}

/** Both sizes draw a 16px glyph: 24px for rows and tags, 28px for headers and toolbars. */
const BOX: Readonly<Record<IconButtonSize, string>> = {
  sm: "size-6",
  md: "size-toolbar",
};

// The same fills, lines and shade as the primary and the plain Button, so they look alike side by side.
const FILLED: Readonly<Partial<Record<IconButtonTone, string>>> = {
  primary:
    "focus-ring-outside border border-btn-primary-edge bg-btn-primary bg-btn-shade text-white shadow-button enabled:hover:bg-btn-primary-hover enabled:active:bg-btn-primary-edge",
  secondary: cx(PLATE, "focus-ring enabled:hover:border-line enabled:hover:bg-(--c-btn-secondary-hover) enabled:active:border-line enabled:active:bg-selected"),
};

/** Tones that bring their own color. Neither the pointer nor the pressed look may change it. */
const OWN_COLOR: Readonly<Partial<Record<IconButtonTone, string>>> = {
  success: "text-success",
  favorite: "text-favorite",
  inherit: "",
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
  const ownColor = OWN_COLOR[tone];
  const keepsColor = ownColor !== undefined;
  return (
    <button
      type={type}
      data-cv-icon-button=""
      aria-label={label}
      title={disabled && disabledReason ? disabledReason : label}
      aria-pressed={pressed === undefined ? undefined : pressed}
      disabled={disabled}
      className={cx(
        // Faded but still answering the pointer, so the tooltip can say why it is disabled. At work it is disabled too, and keeps its color.
        "inline-flex shrink-0 items-center justify-center rounded-md disabled:not-aria-busy:opacity-50",
        tone === "inherit" ? "transition-[background-color]" : COLOR_TRANSITION,
        BOX[size],
        FILLED[tone] ??
          cx(
            "focus-ring",
            showPressed
              ? cx("bg-toolbar-active", SELECTED_OUTLINE, !keepsColor && "text-ink")
              : cx(!keepsColor && "text-ink-muted", "enabled:hover:bg-toolbar-hover enabled:active:bg-toolbar-active"),
          ),
        ownColor,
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
