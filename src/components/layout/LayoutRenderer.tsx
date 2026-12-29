import { useCallback, useEffect, useRef, type RefObject } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { useLayoutStore, type LayoutNode, type LayoutBranch } from "../../stores/layoutStore";
import Pane from "./Pane";

/** The separator's own direction: panes side by side are divided by a vertical bar. */
function sashOrientation(direction: LayoutBranch["direction"]): "vertical" | "horizontal" {
  return direction === "horizontal" ? "vertical" : "horizontal";
}

/** Which window edges a node touches: panes along the top carry the title bar, the top-left one the window buttons, the top-right one the vault toggle. */
export interface PaneEdges {
  top: boolean;
  left: boolean;
  right: boolean;
}

const WINDOW_EDGES: PaneEdges = { top: true, left: true, right: true };

/** The edges each child of a split keeps: side by side, the first leaves the right edge and the second the left; stacked, the second leaves the top. */
export function childEdges(direction: LayoutBranch["direction"], edges: PaneEdges): [PaneEdges, PaneEdges] {
  return direction === "horizontal"
    ? [{ ...edges, right: false }, { ...edges, left: false }]
    : [edges, { ...edges, top: false }];
}

/** The split library gives the keyboard to the line that is dragged. A drag is no reason to take it from a terminal, so it goes back. */
function useKeepFocusWhileDragging(sashRef: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    let before: Element | null = null;
    // The library moves the focus on the document, on the way down: this runs before that, and giveBack after it.
    const remember = () => {
      before = document.activeElement;
    };
    const giveBack = () => {
      const sash = sashRef.current;
      if (!sash || document.activeElement !== sash || before === sash) return;
      sash.blur();
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
    window.addEventListener("pointerdown", remember, true);
    window.addEventListener("pointerdown", giveBack);
    return () => {
      window.removeEventListener("pointerdown", remember, true);
      window.removeEventListener("pointerdown", giveBack);
    };
  }, [sashRef]);
}

interface LayoutRendererProps {
  node: LayoutNode;
  rightSlot?: React.ReactNode;
  edges?: PaneEdges;
}

export default function LayoutRenderer({ node, rightSlot, edges = WINDOW_EDGES }: LayoutRendererProps) {
  if (node.type === "leaf") {
    return <Pane paneId={node.id} rightSlot={rightSlot} edges={edges} />;
  }

  return <BranchRenderer node={node} rightSlot={rightSlot} edges={edges} />;
}

function BranchRenderer({ node, rightSlot, edges }: { node: LayoutBranch; rightSlot?: React.ReactNode; edges: PaneEdges }) {
  const childId0 = node.children[0].id;
  const childId1 = node.children[1].id;

  const handleLayoutChanged = useCallback(
    (layout: Record<string, number>) => {
      const first = layout[childId0];
      const second = layout[childId1];
      if (first !== undefined && second !== undefined) {
        useLayoutStore.getState().updateSizes(node.id, [first, second]);
      }
      document.dispatchEvent(new CustomEvent("conduit:layout-changed"));
    },
    [node.id, childId0, childId1],
  );

  const sashRef = useRef<HTMLDivElement>(null);
  useKeepFocusWhileDragging(sashRef);

  const [edges0, edges1] = childEdges(node.direction, edges);

  return (
    <Group orientation={node.direction} onLayoutChanged={handleLayoutChanged}>
      <Panel
        id={childId0}
        defaultSize={`${node.sizes[0]}%`}
        minSize="10%"
      >
        <LayoutRenderer node={node.children[0]} rightSlot={rightSlot} edges={edges0} />
      </Panel>
      <Separator
        elementRef={sashRef}
        className={`cv-split-sash ${node.direction === "horizontal" ? "w-1" : "h-1"}`}
        data-orientation={sashOrientation(node.direction)}
      />
      <Panel
        id={childId1}
        defaultSize={`${node.sizes[1]}%`}
        minSize="10%"
      >
        <LayoutRenderer node={node.children[1]} rightSlot={rightSlot} edges={edges1} />
      </Panel>
    </Group>
  );
}
