import { useEffect, useRef, useState, type DragEvent } from "react";
import { cx } from "@conduit/design-system";
import { isFromAnotherVault } from "../treeDrag";

interface RootDropZoneProps {
  /** The tree's vault; null for the one in front. */
  vaultId: string | null;
  onDrop: (e: DragEvent) => void;
}

/** Under the last row: what is dropped here moves to the top level. */
export default function RootDropZone({ vaultId, onDrop }: RootDropZoneProps) {
  const [over, setOver] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // It opens downwards, which can be past the end of what the pane shows.
  useEffect(() => {
    if (over) ref.current?.scrollIntoView({ block: "nearest" });
  }, [over]);
  return (
    <div
      ref={ref}
      data-cv-tree-root-drop=""
      className={cx(
        "scroll-mb-3 rounded-md",
        // Thin at rest, and partly under the last row and on the sheet's own space, so the rows have 6px below them as above.
        over ? "h-6 border border-dashed border-accent bg-(--c-drop-bg)" : "-mt-0.5 -mb-1 h-2",
      )}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(!isFromAnotherVault(e.dataTransfer.types, vaultId));
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        onDrop(e);
      }}
    />
  );
}
