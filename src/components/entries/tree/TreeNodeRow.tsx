import { memo } from "react";
import { Tag, TreeRow, type TreeRowProps } from "@conduit/design-system";
import { LockIcon, StarFilledIcon } from "@conduit/design-system/icons";
import KnowledgeBadge, { type KnowledgeCount } from "../../knowledge/KnowledgeBadge";
import ConflictDot from "../../sync/ConflictDot";
import EntryTypeChip from "../EntryTypeChip";
import { getEntryColor, getEntryIcon } from "../entryIcons";
import { isExpandableNode, type TreeNode } from "./treeNode";
import type { TreeRowActions } from "./useRowActions";

interface TreeNodeRowProps {
  node: TreeNode;
  depth: number;
  expanded: boolean;
  selected: boolean;
  /** The tree's one stop for the Tab key. */
  tabStop: boolean;
  dropTarget: boolean;
  draggable: boolean;
  renaming: boolean;
  /** An entry over the plan's limit. */
  locked: boolean;
  favorite: boolean;
  /** A team folder this person may only look at. */
  viewOnly: boolean;
  /** Conflicts and their review are those of the personal vault in front. */
  showsConflicts: boolean;
  /** A session of the entry is open. */
  live: boolean;
  address: string | undefined;
  /** Without room the address is only said, not drawn. */
  roomForAddress: boolean;
  /** How many entries a folder holds. */
  count: number | undefined;
  knowledge: KnowledgeCount | undefined;
  /** In search results: the name of the vault the row is in. */
  vaultTag: string | null;
  actions: TreeRowActions;
}

function leadingOf(node: TreeNode, expanded: boolean, live: boolean): TreeRowProps["leading"] {
  if (node.kind === "entry" && node.entryType) {
    const entry = { entry_type: node.entryType, credential_type: node.credentialType ?? null, icon: node.customIcon ?? null, color: node.customColor ?? null };
    return <EntryTypeChip entry={entry} size="sm" live={live} flat />;
  }
  const Icon = getEntryIcon("folder", expanded, node.customIcon);
  const color = getEntryColor("folder", node.customColor);
  return <Icon size={16} className={color.className} style={color.style} />;
}

/** What the chip, the vault's tag and the right end show, for a screen reader: the row's name stays the entry's name alone. */
function describe({ live, vaultTag, address, count }: Pick<TreeNodeRowProps, "live" | "vaultTag" | "address" | "count">): string | undefined {
  const said = [live && "Connected", vaultTag !== null && `in ${vaultTag}`, address, count !== undefined && `${count} ${count === 1 ? "entry" : "entries"}`];
  return said.filter(Boolean).join(", ") || undefined;
}

/** One entry or folder of a vault's tree. */
function TreeNodeRow({
  node, depth, expanded, selected, tabStop, dropTarget, draggable, renaming, locked, favorite, viewOnly, showsConflicts,
  live, address, roomForAddress, count, knowledge, vaultTag, actions,
}: TreeNodeRowProps) {
  const isFolder = node.kind === "folder";
  return (
    <TreeRow
      depth={depth}
      expanded={isExpandableNode(node) ? expanded : undefined}
      onToggle={() => actions.toggle(node)}
      selected={selected}
      leading={leadingOf(node, expanded, live)}
      meta={count ?? (roomForAddress ? address : undefined)}
      place={
        vaultTag !== null && (
          <Tag data-cv-hit-vault="" title={`In ${vaultTag}`} className="max-w-full">
            <span className="line-clamp-1 break-all text-center whitespace-normal">{vaultTag}</span>
          </Tag>
        )
      }
      aria-description={describe({ live, vaultTag, address, count })}
      data-node-id={node.id}
      data-selected={selected ? "" : undefined}
      tabIndex={tabStop ? 0 : -1}
      dropTarget={dropTarget}
      live={live}
      dimmed={locked}
      rename={renaming ? { value: node.name, label: `Rename ${node.name}`, onDone: (name) => actions.renamed(node, name) } : undefined}
      className="cursor-pointer whitespace-nowrap"
      onFocus={() => actions.focus(node)}
      onClick={(e) => actions.click(node, e)}
      onDoubleClick={() => actions.doubleClick(node)}
      onContextMenu={(e) => actions.menu(node, e)}
      // Dragging in the field picks letters.
      draggable={draggable && !renaming}
      onDragStart={(e) => actions.dragStart(node, e)}
      onDragOver={(e) => actions.dragOver(node, e)}
      onDragLeave={(e) => actions.dragLeave(node, e)}
      onDrop={(e) => actions.drop(node, e)}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate" title={vaultTag === null ? node.name : `${node.name}, in ${vaultTag}`}>{node.name}</span>
        {showsConflicts && <ConflictDot tbl={isFolder ? 2 : 1} rowId={node.id} />}
        {locked && <LockIcon size={16} className="shrink-0 text-ink-muted" />}
        {viewOnly && (
          <span title="View-only" className="flex shrink-0">
            <LockIcon size={16} className="text-warning" />
          </span>
        )}
        {favorite && !locked ? <StarFilledIcon size={12} className="shrink-0 text-favorite" /> : <KnowledgeBadge info={knowledge} />}
      </span>
    </TreeRow>
  );
}

export default memo(TreeNodeRow);
