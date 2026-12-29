import { useLayoutEffect, useRef, type RefObject } from "react";
import { isWhole, offsetClearOfFades, peekingAtStart, revealOffset, roomAfter, shareRoom, type RowScroll, type TabSpan } from "./tabReveal";
import { endSlide, platePlace, slidePlate } from "./tabSlide";

interface TabRow {
  /** All the room there is for tabs. */
  roomRef: RefObject<HTMLDivElement | null>;
  /** The gray track in it, as wide as its tabs. */
  trackRef: RefObject<HTMLDivElement | null>;
  /** The tabs, which scroll inside the track. */
  rowRef: RefObject<HTMLDivElement | null>;
}

interface Measured {
  tabs: HTMLElement[];
  spans: TabSpan[];
  scroll: RowScroll;
}

const px = (value: string) => parseFloat(value) || 0;
const tabsIn = (row: HTMLElement) => [...row.querySelectorAll<HTMLElement>("[data-cv-tab]")];

function measure(room: HTMLElement, row: HTMLElement): Measured {
  const tabs = tabsIn(row);
  const origin = row.getBoundingClientRect().left - row.scrollLeft;
  const spans = tabs.map((t) => {
    const r = t.getBoundingClientRect();
    return { start: r.left - origin, end: r.right - origin };
  });
  const { paddingLeft, paddingRight } = getComputedStyle(room);
  // Not the row's own width: the track is as wide as its tabs, so that one follows from what is decided here.
  const viewport = room.getBoundingClientRect().width - px(paddingLeft) - px(paddingRight);
  return { tabs, spans, scroll: { current: row.scrollLeft, viewport, inset: px(getComputedStyle(row).paddingLeft) } };
}

const ROOM = "--cv-tab-room";

/** What a tab's name lacks to show whole, in px. The browser rounds both widths, and a hair too little cuts three letters. */
function missing(tab: HTMLElement): number {
  const name = tab.querySelector<HTMLElement>(".cv-tab-label");
  if (!name) return 0;
  const most = parseFloat(getComputedStyle(name).maxWidth) || Infinity;
  return Math.max(0, Math.min(name.scrollWidth + 1, most) - name.clientWidth);
}

/** Lets cut names have the room that is empty after the last tab with the row scrolled to `offset`. */
function giveRoom({ tabs, spans, scroll }: Measured, offset: number): void {
  const room = roomAfter(spans, offset, scroll);
  if (room === 0) return;
  shareRoom(tabs.map((tab, i) => (isWhole(spans[i], offset, scroll) ? missing(tab) : 0)), room)
    .forEach((share, i) => share > 0 && tabs[i].style.setProperty(ROOM, `${share}px`));
}

/**
 * Keeps a row of tabs in order. A row whose tabs reach their minimum scrolls, and rests with the active tab whole and
 * no tab cut at its start. What that leaves empty after the last tab goes to the names that are cut. It settles again when its room or a tab changes size and when a tab comes or goes, but a new
 * title never pulls back an active tab the person scrolled away. A tab the start edge leaves mostly hidden is marked
 * (data-cv-tab-peek): a cue that opens it, with no close button to hit. Going from one tab to another also slides the plate there; a
 * tab coming or going does not.
 */
export function useTabRow(activeId: string | null, tabCount: number): TabRow {
  const roomRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const lastOpen = useRef<{ id: string; tabCount: number } | null>(null);

  // Before the frame is painted, so neither the row nor the plate shows for a moment where it does not stay.
  useLayoutEffect(() => {
    const room = roomRef.current;
    const track = trackRef.current;
    const row = rowRef.current;
    const last = lastOpen.current;
    lastOpen.current = activeId ? { id: activeId, tabCount } : null;
    if (!room || !track || !row || !activeId) return;

    const tabOf = (id: string) => tabsIn(row).find((t) => t.dataset.cvTab === id);
    const activeIn = (tabs: HTMLElement[]) => tabs.findIndex((t) => t.dataset.cvTab === activeId);
    const left = last && last.id !== activeId && last.tabCount === tabCount ? tabOf(last.id) : undefined;
    const from = left && platePlace(left);

    let settledAt = row.scrollLeft;
    let activeInView = true;

    const settle = (offset: number, { tabs, spans, scroll }: Measured) => {
      const empty = roomAfter(spans, offset, scroll);
      track.style.maxWidth = empty > 0 ? `calc(100% - ${empty}px)` : "";
      row.scrollLeft = offset;
      settledAt = row.scrollLeft;
      const active = spans[activeIn(tabs)];
      activeInView = !active || isWhole(active, settledAt, scroll);
      const peeking = peekingAtStart(spans, settledAt);
      tabs.forEach((t, i) => t.toggleAttribute("data-cv-tab-peek", peeking[i]));
    };
    const reveal = () => {
      // Read first: without the room their names were given the tabs are narrower, which can pull the row back.
      const current = row.scrollLeft;
      tabsIn(row).forEach((t) => t.style.removeProperty(ROOM));
      const least = measure(room, row);
      // A hidden row has no sizes. It settles when it shows again.
      if (least.scroll.viewport <= 0) return;
      const offset = revealOffset(least.spans, activeIn(least.tabs), { ...least.scroll, current });
      giveRoom(least, offset);
      settle(offset, measure(room, row));
    };
    const stay = () => settle(row.scrollLeft, measure(room, row));

    reveal();
    if (left) endSlide(left);
    const opened = from && tabOf(activeId);
    if (opened) slidePlate(opened, from);

    const resized = new ResizeObserver((entries) => {
      if (activeInView || entries.some((e) => e.target === room)) reveal();
      else stay();
    });
    const watch = () => [room, ...tabsIn(row)].forEach((el) => resized.observe(el));
    watch();
    const swapped = new MutationObserver(watch);
    swapped.observe(row, { childList: true });

    // A narrower track can round the offset down. That is its own doing, not a scroll to follow.
    const onScroll = () => {
      if (row.scrollLeft !== settledAt) stay();
    };
    const onFocus = (e: FocusEvent) => {
      const control = e.target as Element;
      if (!control.matches(":focus-visible")) return;
      const now = measure(room, row);
      const tab = now.tabs.findIndex((t) => t.contains(control));
      if (tab >= 0) settle(offsetClearOfFades(now.spans, tab, now.scroll), now);
    };
    // Opening another tab reveals it; the open one, scrolled away by hand, comes back here.
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element;
      if (!activeInView && !target.closest("button") && tabOf(activeId)?.contains(target)) reveal();
    };
    row.addEventListener("scroll", onScroll, { passive: true });
    row.addEventListener("click", onClick);
    row.addEventListener("focusin", onFocus);
    return () => {
      resized.disconnect();
      swapped.disconnect();
      row.removeEventListener("scroll", onScroll);
      row.removeEventListener("click", onClick);
      row.removeEventListener("focusin", onFocus);
    };
  }, [activeId, tabCount]);

  return { roomRef, trackRef, rowRef };
}
