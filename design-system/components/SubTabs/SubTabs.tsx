import { useRef, type ComponentPropsWithoutRef, type HTMLAttributes, type MouseEvent, type ReactNode, type WheelEvent } from "react";
import { useOverflowFade } from "../../hooks/useOverflowFade";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { IconSlot } from "../shared/IconSlot";
import { SELECTED_LINE } from "../shared/surfaces";
import { RowLeading, type RowLeadingContent } from "../ListRow/ListRow";
import { useChosenInView } from "./useChosenInView";

export interface SubTabListProps extends ComponentPropsWithoutRef<"div"> {
  /** The tablist's accessible name. */
  label: string;
}

// Chromium reports line-based wheel deltas for some mice; a line is about one row of text.
const WHEEL_LINE_PX = 16;

function scrollSideways(e: WheelEvent<HTMLDivElement>): void {
  if (e.deltaX !== 0 || e.deltaY === 0) return;
  e.currentTarget.scrollLeft += e.deltaMode === 1 ? e.deltaY * WHEEL_LINE_PX : e.deltaY;
}

/** The strip of closable sub-tabs over a chat's sessions or a dashboard's articles; the chosen one's line sits right above the screen's bottom rule. */
export function SubTabList({ label, className, children, ...rest }: SubTabListProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const fade = useOverflowFade(rowRef);
  useChosenInView(rowRef);

  // The row that scrolls is a box of its own, so its fade leaves a rule the screen draws on the strip whole.
  return (
    <div role="tablist" aria-label={label} className={cx("min-w-0", className)} {...rest}>
      <div
        ref={rowRef}
        role="presentation"
        className="flex items-end gap-0.5 overflow-x-auto overflow-y-hidden scroll-px-4 pb-1 [scrollbar-width:none]"
        style={fade ? { maskImage: fade } : undefined}
        onWheel={scrollSideways}
      >
        {children}
      </div>
    </div>
  );
}

export interface SubTabProps extends Omit<HTMLAttributes<HTMLElement>, "onSelect" | "title"> {
  selected: boolean;
  onSelect: () => void;
  /** An icon source draws at 16px; an element (an entry kind icon) sizes itself. */
  icon?: RowLeadingContent;
  label: ReactNode;
  /** After the label: a StatusDot, an unsaved-changes mark. */
  after?: ReactNode;
  /** Shows a close button; middle-click closes too. */
  onClose?: () => void;
  /** The close button's name and its tooltip. */
  closeLabel?: string;
  /** The full name, for a label that gets cut off. */
  title?: string;
  /** Gets narrower as the row fills up, down to its drawing, a few letters and its close button. Then the row scrolls. */
  shrinks?: boolean;
  /** A dragged tab would land before this one. */
  dropBefore?: boolean;
  /** This tab is the one being dragged. */
  dragging?: boolean;
}

const TAB = "relative flex h-control-sm items-center rounded-md text-body font-medium";
const FULL = "max-w-56 shrink-0";
// Room for about six letters, as in the app's own tab strip. A shorter name keeps its own width, so no tab is stretched.
const SHRINKS = "min-w-[calc-size(max-content,min(size,7.5rem))] max-w-48";
// The line under the chosen tab lies in the strip's bottom padding, clear of the focus ring. Only the chosen tab may
// carry an after: class: any one of them makes the box, and an unplaced box takes a gap of its own.
const LINE = cx("after:absolute after:-bottom-1 after:h-0.5 after:bg-(--c-tab-underline)", SELECTED_LINE);
const PLAIN_LINE = cx(LINE, "after:inset-x-2.5");
const CLOSABLE_LINE = cx(LINE, "after:left-2.5 after:right-1.5");
const QUIET = "text-(--c-tab-fg) hover:bg-hover hover:text-(--c-tab-fg-hover)";
const tone = (selected: boolean, line: string, pressed: string) => (selected ? cx("text-(--c-tab-fg-active)", line) : cx(QUIET, pressed));

/** One sub-tab. Without onClose it is the tab button itself; with it, a role="tab" box holding the select and close buttons. */
export function SubTab({ selected, onSelect, icon, label, after, onClose, closeLabel = "Close", title, shrinks = false, dropBefore = false, dragging = false, className, onAuxClick, ...rest }: SubTabProps) {
  const box = cx(TAB, shrinks ? SHRINKS : FULL, dragging && "opacity-50");
  const mark = dropBefore && <span data-drop-mark="" className="absolute inset-y-1 -left-px w-0.5 rounded-full bg-accent forced-colors:bg-[Highlight]" />;
  const body = (
    <>
      <RowLeading leading={icon} />
      <span className="truncate">{label}</span>
      {after}
    </>
  );
  if (!onClose) {
    return (
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        title={title}
        onClick={onSelect}
        className={cx(box, "gap-1.5 px-2.5 focus-ring", COLOR_TRANSITION, tone(selected, PLAIN_LINE, "active:bg-selected"), className)}
        {...rest}
      >
        {body}
        {mark}
      </button>
    );
  }
  return (
    <div
      role="tab"
      aria-selected={selected}
      title={title}
      className={cx(box, "pr-1", COLOR_TRANSITION, tone(selected, CLOSABLE_LINE, "has-[>button:first-child:active]:bg-selected"), className)}
      onAuxClick={(e: MouseEvent<HTMLElement>) => {
        onAuxClick?.(e);
        if (e.button === 1) onClose();
      }}
      {...rest}
    >
      <button type="button" className="flex h-full min-w-0 items-center gap-1.5 rounded-md pl-2.5 pr-2 focus-ring" onClick={onSelect}>
        {body}
      </button>
      <button
        type="button"
        aria-label={closeLabel}
        title={closeLabel}
        onClick={onClose}
        className={cx("flex size-5 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-toolbar-hover hover:text-ink active:bg-toolbar-active focus-ring", COLOR_TRANSITION)}
      >
        <IconSlot icon="close" />
      </button>
      {mark}
    </div>
  );
}
