import { type HTMLAttributes, type ReactNode, type Ref } from "react";
import { ChevronDownIcon, ChevronRightIcon } from "../../icons";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { isNumeric } from "../shared/numeric";
import { RowLeading, RowTrailing, type RowLeadingContent } from "../ListRow/ListRow";
import { RenameField, type TreeRowRename } from "./RenameField";

/** Indent per tree level. */
export const TREE_INDENT_PX = 12;
/** The row's own space on the left, and from there to the middle of its 16px chevron. */
const INSET_PX = 4;
const CHEVRON_MIDDLE_PX = INSET_PX + 8;

export interface TreeRowProps extends HTMLAttributes<HTMLDivElement> {
  ref?: Ref<HTMLDivElement>;
  /** 0 for top-level rows; TREE_INDENT_PX of indent per level. */
  depth: number;
  /** Set for rows that can hold children; leaves leave it undefined and keep an empty twistie slot. */
  expanded?: boolean;
  onToggle?: () => void;
  selected?: boolean;
  /** A 16px drawing or an entry's small chip. Both take the chip's width, so names line up. */
  leading?: RowLeadingContent;
  /** At the right end: an address, a user name, or how many a folder holds, passed as a number. It gives way before the name does. */
  meta?: ReactNode;
  /** Where the row is from, as a Tag at the very end: the vault of a search result. A long name leaves it 56px; the meta goes before it. */
  place?: ReactNode;
  trailing?: ReactNode;
  /** The name is being changed: a field stands in its place, and the meta gives it its room. */
  rename?: TreeRowRename;
  /** A drag is over the row and a drop would land in it: the drop fill and an accent outline. */
  dropTarget?: boolean;
  /** A session of the entry is open: its name stands in full ink, beside the dot on its chip. */
  live?: boolean;
  /** Shown but not usable (an entry over the plan's limit): faded, unless selected. */
  dimmed?: boolean;
}

/**
 * One line high, and what is under it is cut off. The empty piece in front holds that line, so a number that needs more
 * room than there is wraps under it and is gone as a whole: the start of a number says nothing.
 */
const NUMBER_LINE = "flex-wrap justify-end before:h-4 before:content-['']";

/**
 * The words whole, then the same words cut. With room for the whole ones both stand on one line, where the cut ones get
 * nothing. Without it the cut ones wrap under them, and this box shows its last line.
 */
const WORDS_LINE = "flex-wrap content-end";
/** So much more than the cut words' share that those get no part of a pixel. */
const WHOLE_WORDS = "shrink-0 grow-99999 pl-4 text-right whitespace-nowrap";
/** With less than 48px for the words even their start says nothing, so they wrap out of sight as well. */
const CUT_WORDS = "flex h-4 min-w-0 flex-1 flex-wrap overflow-hidden before:h-4 before:content-['']";
/** Broken between any two letters and set to the right, so the dots end where every other row's words end. */
const CUT_START = "h-4 min-w-0 flex-1 overflow-hidden text-right break-all whitespace-normal before:content-[attr(data-words)]";

/** Holds a dot and the letter after it together: "grafana.acme...." reads as a typing mistake, so a cut falls behind a letter. */
const NO_BREAK = "\u2060";
const keepDotsWithLetters = (words: string) => words.replace(/\.(?=[^.])/g, `.${NO_BREAK}`);

function MetaWords({ words }: { words: string }) {
  return (
    <>
      <span className={WHOLE_WORDS}>{words}</span>
      <span data-cut="" className={CUT_WORDS}>
        <span className="flex min-w-0 flex-[1_1_4rem] pl-4">
          <span className={CUT_START} data-words={keepDotsWithLetters(words)} />
          <span className="before:content-['…']" />
        </span>
      </span>
    </>
  );
}

/** It gives way before the name does, but keeps enough to tell one vault from another. */
const PLACE = "max-w-42 min-w-14 shrink-99999 justify-end font-normal";

interface TreeState {
  selected: boolean;
  dropTarget: boolean;
  dimmed: boolean;
  live: boolean;
  /** A folder, or an entry that holds others. */
  container: boolean;
}

const isFaded = ({ selected, dropTarget, dimmed }: TreeState) => dimmed && !selected && !dropTarget;

/** Windows' high contrast takes every fill away, so what a fill says needs a line or a color of the system's own. */
const SELECTED_IN_FORCED_COLORS = "forced-colors:outline-1 forced-colors:-outline-offset-1 forced-colors:outline-[Highlight]";
const LINE_IN_FORCED_COLORS = "forced-colors:bg-[CanvasText]";

function treeStateClasses(state: TreeState): string {
  const { selected, dropTarget, live, container } = state;
  const faded = isFaded(state);
  const tone = faded ? "text-ink-muted" : container || selected || live ? "text-ink" : "text-ink-secondary";
  if (dropTarget) return cx(tone, "bg-(--c-drop-bg) outline outline-1 -outline-offset-1 outline-accent");
  if (selected) return cx(tone, "bg-selected", SELECTED_IN_FORCED_COLORS);
  // A pressed button among the actions is not a press of the row: the row keeps its hover fill.
  return cx(tone, "hover:bg-hover active:bg-selected active:has-[button:active]:bg-hover");
}

/**
 * What belongs to what: one line for each level above, under the middle of that level's chevron. They lie under
 * the row's outline, which they would otherwise cut, and are see-through, so they also show on a selected row.
 */
function Lines({ depth }: { depth: number }) {
  return Array.from({ length: depth }, (_, level) => (
    <span
      key={level}
      data-indent-guide=""
      aria-hidden="true"
      className={cx("pointer-events-none absolute inset-y-0 -z-10 w-px bg-line", LINE_IN_FORCED_COLORS)}
      style={{ left: CHEVRON_MIDDLE_PX + level * TREE_INDENT_PX }}
    />
  ));
}

/**
 * A 30px role="treeitem" row. Every row renders the 16px twistie slot, so leaf drawings line up with
 * folder drawings at the same depth. Roving tabIndex and arrow keys belong to the tree. Screen readers name the
 * row by its children alone; what the chip and the meta say goes in aria-description.
 */
export function TreeRow({
  depth,
  expanded,
  onToggle,
  selected = false,
  leading,
  meta,
  place,
  trailing,
  rename,
  dropTarget = false,
  live = false,
  dimmed = false,
  className,
  style,
  children,
  ...rest
}: TreeRowProps) {
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
  const container = expanded !== undefined;
  const hasMeta = !rename && meta !== undefined && meta !== null && meta !== false && meta !== "";
  const numeric = isNumeric(meta);
  const words = typeof meta === "string" && !numeric;
  const state = { selected, dropTarget, dimmed, live, container };
  // Not on the row: its lines run on through the rows around it.
  const fade = isFaded(state) && "opacity-60";
  return (
    <div
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={expanded}
      aria-selected={selected ? true : undefined}
      className={cx(
        "group/row relative isolate flex h-row min-w-0 items-center gap-2 rounded-md text-body focus-ring",
        COLOR_TRANSITION,
        // Words, numbers and a star end on one line, 12px from the row's end. A control brings empty space of its own.
        rename || trailing ? "pr-2" : "pr-3",
        container && "font-medium",
        treeStateClasses(state),
        className,
      )}
      style={{ paddingLeft: `calc(${INSET_PX}px + ${depth * TREE_INDENT_PX}px)`, ...style }}
      {...rest}
    >
      {depth > 0 && <Lines depth={depth} />}
      <span
        data-twistie=""
        data-cv-tree-twistie=""
        aria-hidden="true"
        onClick={(e) => {
          if (expanded === undefined) return;
          e.stopPropagation();
          onToggle?.();
        }}
        className="flex size-4 shrink-0 items-center justify-center text-ink-muted"
      >
        {container && <Chevron size={16} />}
      </span>
      {leading !== undefined && (
        <span data-leading="" aria-hidden="true" className={cx("flex w-chip shrink-0 justify-center", fade)}>
          <RowLeading leading={leading} />
        </span>
      )}
      {/* With meta the name takes only its own width, so what is left over is all the meta gets. The 16px between them are
          the meta's own padding: a name that needs the whole row has them. */}
      {rename ? <RenameField {...rename} /> : <span className={cx("min-w-0 truncate", !hasMeta && "grow", fade)}>{children}</span>}
      {hasMeta && (
        <span
          data-meta=""
          aria-hidden="true"
          className={cx("-ml-2 flex h-4 min-w-0 flex-1 overflow-hidden text-meta font-normal text-ink-muted", words ? WORDS_LINE : NUMBER_LINE, numeric && "tabular-nums", fade)}
        >
          {words ? <MetaWords words={meta} /> : <span className="shrink-0 pl-4 whitespace-nowrap">{meta}</span>}
        </span>
      )}
      {place && !rename && (
        <span data-place="" aria-hidden="true" className={cx("flex", PLACE, fade)}>
          {place}
        </span>
      )}
      {trailing && <RowTrailing>{trailing}</RowTrailing>}
    </div>
  );
}
