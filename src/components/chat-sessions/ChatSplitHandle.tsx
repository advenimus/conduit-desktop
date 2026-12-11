import { useCallback, useState, type RefObject } from "react";
import { useChatSessionTabsStore } from "../../stores/chatSessionTabsStore";
import { notifyLayoutChanged } from "../../lib/native-freeze";
import { cx } from "../ui";

/** Drags the line between a chat and its sessions; the chat's share of the tab is saved when let go. */
export default function ChatSplitHandle({ containerRef }: { containerRef: RefObject<HTMLDivElement | null> }) {
  const [active, setActive] = useState(false);

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      const box = containerRef.current?.getBoundingClientRect();
      if (!box || box.width === 0) return;
      e.preventDefault();
      const shareAt = (x: number) => (x - box.left) / box.width;
      let target = useChatSessionTabsStore.getState().chatShare;
      let frame = 0;
      setActive(true);

      const onMouseMove = (ev: MouseEvent) => {
        target = shareAt(ev.clientX);
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          useChatSessionTabsStore.getState().setChatShare(target);
        });
      };

      const onMouseUp = (ev: MouseEvent) => {
        cancelAnimationFrame(frame);
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", onMouseUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        setActive(false);
        const tabs = useChatSessionTabsStore.getState();
        tabs.setChatShare(shareAt(ev.clientX));
        tabs.saveChatShare();
        notifyLayoutChanged();
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", onMouseUp);
    },
    [containerRef],
  );

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the chat and its sessions"
      data-cv-chat-split=""
      onMouseDown={onMouseDown}
      className="group relative z-10 -mx-1 w-2 shrink-0 cursor-col-resize"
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
