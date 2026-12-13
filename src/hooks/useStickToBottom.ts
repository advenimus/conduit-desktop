import { useEffect, useRef, type DependencyList, type RefObject } from "react";

/** How far from the bottom, in pixels, still counts as at the bottom. */
export const NEAR_BOTTOM_PX = 48;

function scrollParent(from: HTMLElement | null): HTMLElement | null {
  for (let node = from?.parentElement ?? null; node; node = node.parentElement) {
    const overflowY = getComputedStyle(node).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}

/**
 * Keeps the nearest scrolling ancestor of `end` at the bottom as `deps` change, until the user scrolls
 * up. Scrolling back to the bottom follows again, and so does a new `resetKey`, for example another chat.
 */
export function useStickToBottom(end: RefObject<HTMLElement | null>, deps: DependencyList, resetKey: string): void {
  const stuck = useRef(true);
  const shownKey = useRef(resetKey);
  if (shownKey.current !== resetKey) {
    shownKey.current = resetKey;
    stuck.current = true;
  }

  useEffect(() => {
    const scroller = scrollParent(end.current);
    if (!scroller) return;
    const onScroll = () => {
      stuck.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= NEAR_BOTTOM_PX;
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [end]);

  useEffect(() => {
    if (stuck.current) end.current?.scrollIntoView({ block: "end" });
  }, deps);
}
