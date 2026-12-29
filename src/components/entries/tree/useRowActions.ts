import { useLayoutEffect, useMemo, useRef, type DragEvent, type MouseEvent } from "react";
import type { TreeNode } from "./treeNode";

export interface TreeRowActions {
  toggle: (node: TreeNode) => void;
  click: (node: TreeNode, e: MouseEvent) => void;
  doubleClick: (node: TreeNode) => void;
  menu: (node: TreeNode, e: MouseEvent) => void;
  focus: (node: TreeNode) => void;
  /** Null: the name stays as it is. */
  renamed: (node: TreeNode, name: string | null) => void;
  dragStart: (node: TreeNode, e: DragEvent) => void;
  dragOver: (node: TreeNode, e: DragEvent) => void;
  dragLeave: (node: TreeNode, e: DragEvent) => void;
  drop: (node: TreeNode, e: DragEvent) => void;
}

/**
 * The same object for the tree's whole life, always running the newest actions. A row then only draws again
 * when something it shows changed, not each time the tree does: dragging over 1,000 rows redraws two at a time.
 */
export function useRowActions(actions: TreeRowActions): TreeRowActions {
  const newest = useRef(actions);
  useLayoutEffect(() => {
    newest.current = actions;
  });
  return useMemo<TreeRowActions>(
    () => ({
      toggle: (node) => newest.current.toggle(node),
      click: (node, e) => newest.current.click(node, e),
      doubleClick: (node) => newest.current.doubleClick(node),
      menu: (node, e) => newest.current.menu(node, e),
      focus: (node) => newest.current.focus(node),
      renamed: (node, name) => newest.current.renamed(node, name),
      dragStart: (node, e) => newest.current.dragStart(node, e),
      dragOver: (node, e) => newest.current.dragOver(node, e),
      dragLeave: (node, e) => newest.current.dragLeave(node, e),
      drop: (node, e) => newest.current.drop(node, e),
    }),
    [],
  );
}
