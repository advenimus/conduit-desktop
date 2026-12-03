import { useCallback, useState } from "react";
import { useShellStore } from "../../../stores/shellStore";
import { cx } from "../../ui";

interface PaneResizeHandleProps {
  /** The pane edge the handle sits on; dragging away from the pane makes it wider. */
  edge: "left" | "right";
}

/** Drags the vault panel (or the rail that holds it) wider or narrower, and saves the width when let go. */
export default function PaneResizeHandle({ edge }: PaneResizeHandleProps) {
  const [active, setActive] = useState(false);

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = useShellStore.getState().vaultWidth;
      const widthAt = (x: number) => startWidth + (edge === "left" ? startX - x : x - startX);
      let target = startWidth;
      let frame = 0;
      setActive(true);

      // One layout pass per frame: the sessions beside the panel reflow with it.
      const onMouseMove = (ev: MouseEvent) => {
        target = widthAt(ev.clientX);
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          useShellStore.getState().setVaultWidth(target);
        });
      };

      const onMouseUp = (ev: MouseEvent) => {
        cancelAnimationFrame(frame);
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", onMouseUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        setActive(false);
        const shell = useShellStore.getState();
        shell.setVaultWidth(widthAt(ev.clientX));
        shell.saveVaultWidth();
        document.dispatchEvent(new CustomEvent("conduit:layout-changed"));
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", onMouseUp);
    },
    [edge],
  );

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize vaults"
      data-cv-pane-resize=""
      onMouseDown={onMouseDown}
      className={cx("group absolute top-0 bottom-0 z-10 w-2 cursor-col-resize", edge === "left" ? "-left-1" : "-right-1")}
    >
      <div
        className={cx(
          "absolute top-0 bottom-0 left-0.5 w-1 transition-[background-color]",
          active ? "bg-accent duration-0" : "bg-transparent duration-100 group-hover:bg-accent group-hover:delay-300",
        )}
      />
    </div>
  );
}
