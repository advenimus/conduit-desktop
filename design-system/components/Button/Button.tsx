import { Children, type AriaAttributes, type ComponentPropsWithRef, type ReactNode } from "react";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { titleWhenCut } from "../shared/cutTitle";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { DISABLED, PLATE, SELECTED_OUTLINE } from "../shared/surfaces";
import { Spinner } from "../Spinner/Spinner";

export type ButtonVariant = "primary" | "secondary" | "neutral-strong" | "ghost" | "ghost-danger" | "danger" | "link";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ComponentPropsWithRef<"button"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconSource;
  iconEnd?: IconSource;
  /** Disables the button and swaps the icon for a spinner; the label stays visible text. */
  loading?: boolean;
  /** Visible label while loading, for example "Opening..."; the children otherwise. */
  loadingLabel?: string;
  fullWidth?: boolean;
  /**
   * In a bar narrower than 576px only the icon shows. The bar is the nearest `@container`. Give an `icon`, and the words
   * once more as `aria-label` and `title`.
   */
  iconWhenNarrow?: boolean;
  /**
   * The button may get narrower than its words, which then end in dots, with a tooltip that says them whole. For words
   * that hold a name. Drawings and a Kbd stay whole.
   */
  truncate?: boolean;
}

const BASE = "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md select-none focus-ring-outside";

const TEXT: Readonly<Record<ButtonSize, string>> = {
  sm: "text-meta",
  md: "text-body",
  lg: "text-body",
};

const HEIGHT: Readonly<Record<ButtonSize, string>> = {
  sm: "h-control-sm",
  md: "h-control",
  lg: "h-control-lg",
};

interface SidePadding {
  start: string;
  startIcon: string;
  end: string;
  endIcon: string;
}

// A drawing has empty space inside its own box, so the side it sits on takes 2px less: the button then looks evenly filled.
const PADDING: Readonly<Record<ButtonSize, SidePadding>> = {
  sm: { start: "pl-2", startIcon: "pl-1.5", end: "pr-2", endIcon: "pr-1.5" },
  md: { start: "pl-3", startIcon: "pl-2.5", end: "pr-3", endIcon: "pr-2.5" },
  lg: { start: "pl-4", startIcon: "pl-3.5", end: "pr-4", endIcon: "pr-3.5" },
};

const PLAIN = cx(PLATE, "font-medium hover:border-line hover:bg-(--c-btn-secondary-hover) active:border-line active:bg-selected");

const VARIANT: Readonly<Record<ButtonVariant, string>> = {
  primary:
    "border border-btn-primary-edge bg-btn-primary bg-btn-shade font-medium text-white shadow-button hover:bg-btn-primary-hover active:bg-btn-primary-edge",
  secondary: PLAIN,
  // An older name for the plain button, from when that one was gray.
  "neutral-strong": PLAIN,
  ghost: "border border-transparent bg-transparent font-medium text-ink-secondary hover:bg-hover hover:text-ink active:bg-selected",
  "ghost-danger": "border border-transparent bg-transparent font-medium text-danger hover:bg-(--c-menu-danger-hover-bg) active:bg-danger-pressed",
  danger:
    "border border-btn-danger-edge bg-btn-danger bg-btn-shade font-medium text-white shadow-button hover:bg-btn-danger-hover active:bg-btn-danger-edge",
  // The ring keeps 2px off the letters, since a link has no padding of its own.
  link: "border-0 bg-transparent text-link underline-offset-2 hover:text-link-hover hover:underline focus-visible:outline-offset-2",
};

// A quiet button has no edge, so while its menu is open, or while it is switched on, a fill says so.
const GHOST_ON = cx("border border-transparent bg-toolbar-active font-medium text-ink", SELECTED_OUTLINE);

const isTrue = (value: unknown) => value === true || value === "true";

/** What only unfolds more of the page (aria-expanded without aria-haspopup) shows that by itself. */
function isOn(rest: AriaAttributes): boolean {
  return isTrue(rest["aria-pressed"]) || (Boolean(rest["aria-haspopup"]) && isTrue(rest["aria-expanded"]));
}

// The same square as a button without words, until there is room for them.
const NARROW: Readonly<Record<ButtonSize, string>> = {
  sm: "@max-xl:aspect-square @xl:pl-1.5 @xl:pr-2",
  md: "@max-xl:aspect-square @xl:pl-2.5 @xl:pr-3",
  lg: "@max-xl:aspect-square @xl:pl-3.5 @xl:pr-4",
};

/** The words in boxes of their own, which can be cut. What stands among them, such as a Kbd, stays as it is. */
function cuttable(label: ReactNode, shown?: string): ReactNode[] {
  const parts: ReactNode[] = [];
  let words = "";
  const endWords = () => {
    if (!words) return;
    parts.push(
      <span key={`words-${parts.length}`} className={cx("min-w-0 truncate", shown)} onPointerEnter={titleWhenCut}>
        {words}
      </span>,
    );
    words = "";
  };
  for (const child of Children.toArray(label)) {
    if (typeof child === "string" || typeof child === "number") {
      words += child;
      continue;
    }
    endWords();
    parts.push(child);
  }
  endWords();
  return parts;
}

function boxClasses(size: ButtonSize, iconStart: boolean, iconEnd: boolean, iconOnly: boolean, narrow: boolean): string {
  if (iconOnly) return cx(HEIGHT[size], "aspect-square");
  if (narrow) return cx(HEIGHT[size], NARROW[size]);
  const pad = PADDING[size];
  return cx(HEIGHT[size], iconStart ? pad.startIcon : pad.start, iconEnd ? pad.endIcon : pad.end);
}

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  iconEnd,
  loading = false,
  loadingLabel,
  fullWidth = false,
  iconWhenNarrow = false,
  truncate = false,
  type = "button",
  disabled,
  className,
  children,
  ...rest
}: ButtonProps) {
  const leading = loading ? (
    <Spinner className="shrink-0" />
  ) : icon ? (
    <IconSlot icon={icon} size={16} className="shrink-0" />
  ) : null;
  const label = loading && loadingLabel ? loadingLabel : children;
  const trailing = iconEnd && !loading;
  const iconOnly = Children.toArray(label).length === 0;
  const narrow = iconWhenNarrow && leading !== null && !trailing;
  const filled = variant === "ghost" && isOn(rest);
  const shown = narrow && !iconOnly ? "hidden @xl:inline" : undefined;
  let words: ReactNode = label;
  if (truncate) words = cuttable(label, shown);
  else if (shown) words = <span className={shown}>{label}</span>;

  return (
    <button
      type={type}
      data-cv-text-button=""
      // Quiet words fall short on the fill, so parts.css darkens them as it does on a selected row.
      data-selected={filled ? "" : undefined}
      disabled={disabled || loading}
      aria-busy={loading ? "true" : undefined}
      className={cx(
        BASE,
        COLOR_TRANSITION,
        TEXT[size],
        variant !== "link" && boxClasses(size, leading !== null, Boolean(trailing), iconOnly, narrow),
        filled ? GHOST_ON : VARIANT[variant],
        // A busy button keeps its color: it is at work, not out of reach.
        loading ? "pointer-events-none" : DISABLED,
        fullWidth && "w-full",
        truncate && "min-w-0 [&_kbd]:shrink-0",
        truncate && narrow && "@max-xl:shrink-0",
        className,
      )}
      {...rest}
    >
      {leading}
      {words}
      {trailing && <IconSlot icon={iconEnd} size={16} className="shrink-0" />}
    </button>
  );
}
