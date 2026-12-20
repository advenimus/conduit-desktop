import { useLayoutEffect, useState, type RefObject } from "react";

const FADE_PX = 16;

export interface OverflowEdges {
  readonly start: boolean;
  readonly end: boolean;
}

export function overflowEdges({ scrollLeft, scrollWidth, clientWidth }: Pick<HTMLElement, "scrollLeft" | "scrollWidth" | "clientWidth">): OverflowEdges {
  return { start: scrollLeft > 0, end: scrollLeft + clientWidth < scrollWidth - 1 };
}

/** A mask that fades only the edges with more content past them, so a cut tab reads as "more this way". */
export function fadeMask({ start, end }: OverflowEdges): string | undefined {
  if (!start && !end) return undefined;
  const from = start ? `transparent, #000 ${FADE_PX}px` : "#000, #000";
  const to = end ? `#000 calc(100% - ${FADE_PX}px), transparent` : "#000";
  return `linear-gradient(to right, ${from}, ${to})`;
}

/** Tracks which edges of a horizontal scroller hide content, through scrolling, resizing and children changing. */
export function useOverflowFade(ref: RefObject<HTMLElement | null>): string | undefined {
  const [edges, setEdges] = useState<OverflowEdges>({ start: false, end: false });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const next = overflowEdges(el);
      setEdges((prev) => (prev.start === next.start && prev.end === next.end ? prev : next));
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    resize?.observe(el);
    const children = new MutationObserver(update);
    children.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      el.removeEventListener("scroll", update);
      resize?.disconnect();
      children.disconnect();
    };
  }, [ref]);

  return fadeMask(edges);
}
