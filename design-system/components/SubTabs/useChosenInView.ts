import { useLayoutEffect, useRef, type RefObject } from "react";
import { FADE_PX } from "../../hooks/useOverflowFade";
import { watchSizes } from "../../hooks/watchSizes";

/** Where the chosen tab lies in the row's content, and how much of the row shows at once. */
export interface TabPlace {
  readonly start: number;
  readonly end: number;
  readonly width: number;
}

const CHOSEN_TAB = '[role="tab"][aria-selected="true"]';
const ROUNDING_PX = 1;

/** The shortest scroll that shows the tab clear of the fades. One too wide for that shows its start. */
export function offsetToShow({ start, end, width }: TabPlace, offset: number): number {
  const most = start - FADE_PX;
  const least = Math.min(end + FADE_PX - width, most);
  return Math.max(0, Math.min(Math.max(offset, least), most));
}

export function isInView({ start, end, width }: TabPlace, offset: number): boolean {
  const needed = Math.min(end, start - FADE_PX + width);
  return offset <= start + ROUNDING_PX && offset + width >= needed - ROUNDING_PX;
}

function placeOf(row: HTMLElement, tab: Element): TabPlace {
  const origin = row.getBoundingClientRect().left - row.scrollLeft;
  const { left, right } = tab.getBoundingClientRect();
  return { start: left - origin, end: right - origin, width: row.clientWidth };
}

interface Following {
  chosen: Element | null;
  /** The person has not scrolled the chosen tab out of view. */
  inView: boolean;
  /** A scroll is judged by the sizes the person saw, not by a title that loaded in the same frame. */
  place: TabPlace | null;
}

function settle(row: HTMLElement, following: Following): void {
  // A hidden row has no sizes. It is measured when it shows again.
  if (row.clientWidth === 0) return;
  following.place = following.chosen && placeOf(row, following.chosen);
  // Not scrollIntoView: that also moves everything around the row that can scroll.
  if (following.place && following.inView) row.scrollLeft = offsetToShow(following.place, row.scrollLeft);
}

/**
 * Scrolls a row to its chosen tab when another one is chosen, and again when sizes change, such as a title that
 * loads. A tab the person scrolled out of view stays there until another is chosen.
 */
export function useChosenInView(rowRef: RefObject<HTMLElement | null>): void {
  const followingRef = useRef<Following>({ chosen: null, inView: true, place: null });

  useLayoutEffect(() => {
    const row = rowRef.current;
    const chosen = row?.querySelector(CHOSEN_TAB) ?? null;
    if (!row || chosen === followingRef.current.chosen) return;
    followingRef.current = { chosen, inView: true, place: null };
    settle(row, followingRef.current);
  });

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const onScroll = () => {
      const following = followingRef.current;
      if (following.place) following.inView = isInView(following.place, row.scrollLeft);
    };
    row.addEventListener("scroll", onScroll, { passive: true });
    const unwatch = watchSizes(row, () => settle(row, followingRef.current));
    return () => {
      row.removeEventListener("scroll", onScroll);
      unwatch();
    };
  }, [rowRef]);
}
