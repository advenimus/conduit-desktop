import type { HTMLAttributes, ReactNode, Ref } from "react";
import { ChevronDownIcon, ChevronRightIcon } from "../../lib/icons";
import { cx } from "./cx";
import { RowLeading, RowTrailing, rowStateClasses, type RowLeadingContent } from "./ListRow";

/** Indent per tree level, shared with the side bar's EntryTree. */
export const TREE_INDENT_PX = 12;

export interface TreeRowProps extends HTMLAttributes<HTMLDivElement> {
  ref?: Ref<HTMLDivElement>;
  /** 0 for top-level rows; TREE_INDENT_PX of indent per level. */
  depth: number;
  /** Set for rows that can hold children; leaves leave it undefined and keep an empty twistie slot. */
  expanded?: boolean;
  onToggle?: () => void;
  selected?: boolean;
  inactive?: boolean;
  leading?: RowLeadingContent;
  trailing?: ReactNode;
  /** Drawn behind the row's content, for example indent guides; the row is its positioning box. */
  guides?: ReactNode;
  /** A drag is over the row and a drop would land in it: the drop fill and an accent outline. */
  dropTarget?: boolean;
  /** Shown but not usable (an entry over the plan's limit): faded, unless selected. */
  dimmed?: boolean;
}

function treeStateClasses(selected: boolean, inactive: boolean, dropTarget: boolean, dimmed: boolean): string {
  if (dropTarget) return "bg-(--c-drop-bg) text-ink-secondary outline outline-1 -outline-offset-1 outline-accent";
  if (dimmed && !selected) return "text-ink-muted opacity-60 hover:bg-hover";
  return rowStateClasses(selected, inactive);
}

/**
 * A 28px role="treeitem" row with a 4px radius (spec 3.5, 4.14). Every row renders the 16px twistie slot, so leaf icons
 * line up with folder icons at the same depth. Roving tabIndex and arrow keys belong to the tree.
 */
export function TreeRow({
  depth,
  expanded,
  onToggle,
  selected = false,
  inactive = false,
  leading,
  trailing,
  guides,
  dropTarget = false,
  dimmed = false,
  className,
  style,
  children,
  ...rest
}: TreeRowProps) {
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={expanded}
      aria-selected={selected ? true : undefined}
      className={cx("group/row relative flex h-row min-w-0 items-center gap-2 rounded pr-2 text-body", treeStateClasses(selected, inactive, dropTarget, dimmed), className)}
      style={{ paddingLeft: `calc(4px + ${depth * TREE_INDENT_PX}px)`, ...style }}
      {...rest}
    >
      {guides}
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
        {expanded !== undefined && <Chevron size={16} />}
      </span>
      <RowLeading leading={leading} />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {trailing && <RowTrailing>{trailing}</RowTrailing>}
    </div>
  );
}
