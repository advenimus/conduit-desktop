import type { HTMLAttributes, MouseEventHandler, ReactElement, ReactNode, Ref } from "react";
import { CheckboxBox } from "../Checkbox/Checkbox";
import { WORDS_COVER } from "../shared/cover";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { IconSlot, type IconSource } from "../shared/IconSlot";
import { isNumeric } from "../shared/numeric";
import { SELECTED_OUTLINE } from "../shared/surfaces";

/** A semantic icon name, an icon component, or any element (an entry icon in its own color). */
export type RowLeadingContent = IconSource | ReactElement;

export interface ListRowProps extends Omit<HTMLAttributes<HTMLElement>, "onClick"> {
  /** Makes the row a <button>. */
  onClick?: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  ref?: Ref<HTMLElement>;
  selected?: boolean;
  /** An icon source draws in a 16px box; an element (a 28px icon tile, an entry icon) sizes itself. */
  leading?: RowLeadingContent;
  /** Always visible after the label, inside the clickable button: badges, timestamps, type labels. */
  meta?: ReactNode;
  /** Small IconButtons or a decorative chevron, shown on hover or focus-within and hidden with opacity only. */
  trailing?: ReactNode;
  /** The trailing actions are always in sight, for a row whose actions are the reason it is there. Not with `trailingOverlay`. */
  trailingVisible?: boolean;
  /** With `trailingVisible`, on a row without `onClick`: where the row is under 256px wide the actions take a line of their own under the words. */
  trailingWraps?: boolean;
  /**
   * The trailing actions cover the meta instead of taking their own column: the meta fades out on
   * hover or focus-within, so the row keeps the width and right edge of rows without actions. The
   * actions sit on the surface the row is on (`--row-surface`, the overlay surface unless an ancestor sets
   * it) in the row's own state color, and the label fades into them across their left padding.
   */
  trailingOverlay?: boolean;
  /** A second line; the row becomes 44px. */
  description?: ReactNode;
  /** "md" (30px) in side panes, "lg" (at least 38px) in content lists: it grows when its own words stand on two lines. */
  size?: "md" | "lg";
  /** A one-line row takes the 12px side inset of two-line rows, so icons line up in a list that mixes both. */
  wideInset?: boolean;
  /** Belongs to the row above it: what it starts with stands under the first word of that row. */
  nested?: boolean;
  /** A further line under all of the above, up to the row's right edge (tags, where a chat came from); the row then grows to fit. */
  detail?: ReactNode;
  /** With onCheckedChange, a leading checkbox: the row becomes its <label>, so a click anywhere toggles it. */
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
}

const ARIA_SELECTED_ROLES = new Set(["option", "treeitem", "row", "gridcell", "tab"]);
// parts.css does that for these roles by aria-selected; a selected tab needs data-selected as well.
const RESCOPED_ROLES = new Set(["option", "treeitem", "row", "gridcell"]);

export function rowStateClasses(selected: boolean): string {
  return selected ? cx("bg-selected text-ink", SELECTED_OUTLINE) : "text-ink-secondary hover:bg-hover";
}

/** aria-selected inside a listbox, tree or grid; data-selected elsewhere. Both darken the quiet text, links and edges in the row. */
export function selectionAttributes(selected: boolean, role: string | undefined): Record<string, string> {
  if (!selected) return {};
  if (!role || !ARIA_SELECTED_ROLES.has(role)) return { "data-selected": "" };
  return RESCOPED_ROLES.has(role) ? { "aria-selected": "true" } : { "aria-selected": "true", "data-selected": "" };
}

function isIconSource(value: RowLeadingContent): value is IconSource {
  return typeof value === "string" || typeof value === "function" || !("props" in value);
}

export function RowLeading({ leading, className }: { leading?: RowLeadingContent; className?: string }) {
  if (leading === undefined) return null;
  if (!isIconSource(leading)) return <span className={cx("flex shrink-0 items-center justify-center", className)}>{leading}</span>;
  return (
    <span className={cx("flex size-4 shrink-0 items-center justify-center", className)}>
      <IconSlot icon={leading} />
    </span>
  );
}

const REVEAL = "opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100";
// 2px inside the row, so the row's focus ring stays whole. Only the actions in it take a click: beside them it goes to the row.
const OVERLAY = cx(WORDS_COVER, "right-0.5 rounded-r bg-(--row-surface,var(--c-overlay)) pr-0.5 [&>*]:pointer-events-auto");
// The press is read from the button right before the actions: group-has-* would restyle the whole window on every new element.
const OVERLAY_STATE = {
  hover: "group-hover/row:bg-[image:linear-gradient(var(--c-hover),var(--c-hover))] [:active+&]:bg-[image:linear-gradient(var(--c-selected),var(--c-selected))]",
  selected: "bg-[image:linear-gradient(var(--c-selected),var(--c-selected))]",
} as const;
type OverlayState = keyof typeof OVERLAY_STATE;
// Over a detail line the actions stay beside the name, where the meta is, and leave the detail to be read.
const OVERLAY_PLACE = { row: "inset-y-0.5", oneLine: "top-0.5 h-6", twoLines: "top-0.5 h-10" } as const;
type OverlayPlace = keyof typeof OVERLAY_PLACE;

export function RowMeta({ children, fades = false, className }: { children: ReactNode; fades?: boolean; className?: string }) {
  return (
    <span
      className={cx(
        "flex shrink-0 items-center gap-2 text-meta text-ink-muted tabular-nums",
        fades && "transition-opacity group-hover/row:opacity-0 group-focus-within/row:opacity-0",
        className,
      )}
    >
      {children}
    </span>
  );
}

// A quiet button's words start 8px inside it, so it reaches that far back and they stand under the name.
const WRAPPED_START = { words: "@max-3xs/row:-ml-2", drawing: "@max-3xs/row:pl-4" } as const;
const WRAPPED_ROW = "@max-3xs/row:h-auto @max-3xs/row:flex-wrap @max-3xs/row:gap-y-0 @max-3xs/row:pt-1 @max-3xs/row:pb-2";

interface RowTrailingProps {
  children: ReactNode;
  overlay?: boolean;
  /** In sight without the pointer. */
  visible?: boolean;
  /** Beside a name with a line under it, the actions stand on the name's own line. */
  besideName?: boolean;
  /** Under the words in a narrow row: "words" when the row starts with them, "drawing" when a 16px drawing comes first. */
  wraps?: keyof typeof WRAPPED_START;
  state?: OverlayState;
  place?: OverlayPlace;
}

export function RowTrailing({ children, overlay = false, visible = false, besideName = false, wraps, state = "hover", place = "row" }: RowTrailingProps) {
  return <span className={cx("flex shrink-0 items-center gap-0.5", !visible && REVEAL, besideName && "h-5 self-start", wraps && cx("@max-3xs/row:h-auto @max-3xs/row:w-full", WRAPPED_START[wraps]), overlay && cx(OVERLAY, OVERLAY_PLACE[place], OVERLAY_STATE[state]))}>{children}</span>;
}

/** The space at the row's sides. A nested row has the 16px drawing and the 8px gap of the row above it on top. */
const INSET = {
  own: { narrow: "px-2", wide: "px-3" },
  nested: { narrow: "pr-2 pl-8", wide: "pr-3 pl-9" },
} as const;

interface RowUse {
  selected: boolean;
  disabled: boolean;
  /** Something happens on a click, or actions appear under the pointer. A row that only shows something stays still. */
  live: boolean;
  /** Where the press shows: on the row when it is the button, on the wrapper when the button is inside. */
  pressed: "self" | "inner" | "none";
}

const PRESSED = { self: "active:bg-selected", inner: "has-[>button:active]:bg-selected", none: "" } as const;

function listRowState({ selected, disabled, live, pressed }: RowUse): string {
  if (selected || (live && !disabled)) return cx(rowStateClasses(selected), !selected && PRESSED[pressed]);
  return "text-ink-secondary";
}

/**
 * A 30px row (38px or more at size lg, 44px with a description, taller with a detail line). Clickable rows are a <button>; a clickable row
 * with trailing actions wraps that button, so no button sits inside another. A checkbox row is a <label> and takes no trailing actions.
 */
export function ListRow({
  selected = false,
  leading,
  meta,
  trailing,
  trailingVisible = false,
  trailingWraps = false,
  trailingOverlay = false,
  description,
  detail,
  size = "md",
  wideInset = false,
  nested = false,
  checked = false,
  onCheckedChange,
  onClick,
  disabled,
  role,
  className,
  children,
  ref,
  ...rest
}: ListRowProps) {
  const wide = Boolean(description || wideInset);
  const height = detail ? cx("h-auto", size === "lg" ? "py-1.5" : "py-1") : description ? "h-row-2line" : size === "lg" ? "min-h-row-lg py-1" : "h-row";
  // Rows in a page lead with a name. In a side pane the names stay quiet, but for the chosen one: its fill is close to the one under the pointer.
  const named = selected || size === "lg" || wide;
  const rowBox = cx(
    "flex w-full min-w-0 items-center gap-2 rounded-md text-left text-body",
    role === "option" ? "focus-fill" : "focus-ring",
    COLOR_TRANSITION,
    INSET[nested ? "nested" : "own"][wide ? "wide" : "narrow"],
    height,
  );
  const state = (use: Pick<RowUse, "live" | "pressed">) => listRowState({ selected, disabled: Boolean(disabled), ...use });
  const selection = selectionAttributes(selected, role);
  const overlay = trailingOverlay && !trailingVisible && Boolean(trailing);
  const shown = { visible: trailingVisible, besideName: trailingVisible && Boolean(detail) };
  const place: OverlayPlace = !detail ? "row" : description ? "twoLines" : "oneLine";
  const hasMeta = meta !== undefined && meta !== null && meta !== false;
  const box = onCheckedChange && <CheckboxBox checked={checked} disabled={disabled} onChange={onCheckedChange} />;
  // The meta keeps its strength: beside a row nobody can pick it often says why ("Here now", "already back").
  const dim = disabled && "opacity-50";
  const words = (
    <>
      <span className={cx("truncate", named && "font-medium text-ink")}>{children}</span>
      {description && <span className={cx("truncate text-meta text-ink-muted", isNumeric(description) && "tabular-nums")}>{description}</span>}
    </>
  );
  const content = detail ? (
    // A grid, so the detail runs under the meta and is still read before it, right after the name it belongs to.
    <span className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)_auto] items-center">
      {(box || leading !== undefined) && (
        <span className={cx("col-start-1 row-start-1 mr-2 flex items-center gap-2", dim)}>
          {box}
          <RowLeading leading={leading} />
        </span>
      )}
      <span className={cx("col-start-2 row-start-1 flex min-w-0 flex-col", dim)}>{words}</span>
      <span className={cx("col-span-2 col-start-2 row-start-2 mt-0.5 min-w-0 text-meta text-ink-muted", dim)}>{detail}</span>
      {hasMeta && (
        <RowMeta fades={overlay} className="col-start-3 row-start-1 ml-2">
          {meta}
        </RowMeta>
      )}
    </span>
  ) : (
    <>
      {box && <span className={cx("flex shrink-0", dim)}>{box}</span>}
      <RowLeading leading={leading} className={cx(dim)} />
      <span className={cx("flex min-w-0 flex-1 flex-col", dim)}>{words}</span>
      {hasMeta && <RowMeta fades={overlay}>{meta}</RowMeta>}
    </>
  );

  if (onCheckedChange) {
    return (
      <label
        ref={ref as Ref<HTMLLabelElement>}
        {...selection}
        className={cx("group/row", rowBox, state({ live: true, pressed: "self" }), className)}
        {...rest}
      >
        {content}
      </label>
    );
  }

  if (!onClick) {
    if (trailingWraps && trailingVisible && trailing) {
      return (
        <div className={cx("@container/row", className)}>
          <div ref={ref as Ref<HTMLDivElement>} role={role} {...selection} className={cx("group/row", rowBox, WRAPPED_ROW, state({ live: Boolean(role), pressed: "none" }))} {...rest}>
            <span className="flex min-w-0 flex-1 items-center gap-2 @max-3xs/row:basis-full">{content}</span>
            <RowTrailing {...shown} wraps={leading === undefined ? "words" : "drawing"}>{trailing}</RowTrailing>
          </div>
        </div>
      );
    }
    return (
      <div ref={ref as Ref<HTMLDivElement>} role={role} {...selection} className={cx("group/row", overlay && "relative", rowBox, state({ live: Boolean((trailing && !trailingVisible) || role), pressed: "none" }), className)} {...rest}>
        {content}
        {trailing && <RowTrailing {...shown} overlay={overlay} state={selected ? "selected" : "hover"} place={place}>{trailing}</RowTrailing>}
      </div>
    );
  }

  if (!trailing) {
    return (
      <button
        ref={ref as Ref<HTMLButtonElement>}
        type="button"
        role={role}
        disabled={disabled}
        onClick={onClick}
        {...selection}
        className={cx("group/row", rowBox, state({ live: true, pressed: "self" }), className)}
        {...rest}
      >
        {content}
      </button>
    );
  }

  return (
    <div role={role} {...selection} className={cx("group/row relative flex min-w-0 items-center rounded-md", COLOR_TRANSITION, !overlay && "pr-1", state({ live: true, pressed: "inner" }))}>
      <button ref={ref as Ref<HTMLButtonElement>} type="button" disabled={disabled} onClick={onClick} className={cx(rowBox, "flex-1", className)} {...rest}>
        {content}
      </button>
      <RowTrailing {...shown} overlay={overlay} state={selected ? "selected" : "hover"} place={place}>{trailing}</RowTrailing>
    </div>
  );
}
