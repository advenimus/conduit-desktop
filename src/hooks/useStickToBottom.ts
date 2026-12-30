import { useLayoutEffect, useState, type RefObject } from "react";
import { prefersReducedMotion } from "@conduit/design-system";

/** How far from the bottom, in pixels, still counts as at the bottom. */
export const NEAR_BOTTOM_PX = 48;
/** The browser rounds positions, so a difference this small is not a move. */
const ROUNDING_PX = 1;
/** How a user starts to scroll. */
const USER_INPUT = ["wheel", "pointerdown", "keydown"] as const;
/** A control or a folded row that opens more of the chat below itself, still closed. */
const OPENS_MORE = '[aria-expanded="false"]:not([aria-haspopup]), details:not([open]) > summary';

/** The scrolling a control does for the user, so a smooth scroll never reads as the user's own. */
export interface ChatScroll {
  /** Scrolls to the bottom, smoothly unless the system asks for less motion, and follows it. */
  follow: () => void;
  /** Stops following, for a scroll to a place in the chat; only the user's own scrolling follows again. */
  hold: () => void;
}

/** What decides which part of the chat shows: its end, a control that took the user to a place in it, or the user's own scrolling. */
export interface ChatPlace {
  heldBy: () => "end" | "jump" | "user";
  /** Goes to the end and follows it. After a change above what shows, so the move the browser makes for it never reads as the user's own. */
  backToEnd: () => void;
}

interface Place {
  top: number;
  /** How much further down the chat can scroll. */
  room: number;
}

/** What the user has done in the chat since a control took them to a place in it. */
type SinceJump = "nothing" | "touched" | "clicked";

const START: Place = { top: 0, room: 0 };
const placeOf = (el: HTMLElement): Place => ({ top: el.scrollTop, room: el.scrollHeight - el.clientHeight - el.scrollTop });

function createFollower() {
  let scroller: HTMLElement | null = null;
  let content: Element | null = null;
  let following = true;
  let sinceJump: SinceJump | null = null;
  let seen = START;
  /** The user just opened something in the chat, which is drawn within two frames. */
  let opening = false;

  // Compared with where the chat was last seen, as text can arrive before the scroll is reported, and with
  // how far it can scroll now, as content that shrinks moves the chat by itself.
  const look = (el: HTMLElement) => {
    const now = placeOf(el);
    const unmoved = Math.min(seen.top, now.top + now.room);
    const movedUp = now.top < unmoved - ROUNDING_PX;
    const movedToEnd = now.top > seen.top && now.room < seen.room;
    if (movedUp && sinceJump === "touched") sinceJump = null;
    // An answer given after a jump to its question is a click, and the reply goes on below it.
    const wantsEnd = sinceJump === "clicked" ? !movedUp : movedToEnd && sinceJump !== "nothing";
    following = following ? !movedUp : wantsEnd && now.room <= NEAR_BOTTOM_PX;
    // Steps too small to count add up, so a slow scroll up is still seen.
    seen = following ? { ...now, top: Math.max(now.top, unmoved) } : now;
  };

  const toEnd = () => {
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight;
    seen = placeOf(scroller);
  };
  const settle = () => {
    if (!scroller) return;
    look(scroller);
    // What the user opened to read stays in view, when following it to its end would push it out.
    if (following && opening && seen.room > NEAR_BOTTOM_PX) following = false;
    if (following) toEnd();
  };
  const sizes = new ResizeObserver(settle);

  const restart = () => {
    following = true;
    sinceJump = null;
    seen = START;
  };

  return {
    restart,
    backToEnd() {
      if (!following) restart();
      toEnd();
    },
    attach(el: HTMLElement) {
      const scrolled = () => look(el);
      const touched = () => {
        if (sinceJump !== null) sinceJump = "touched";
      };
      const clicked = ({ target }: MouseEvent) => {
        if (target instanceof Element && target.closest(OPENS_MORE)) {
          opening = true;
          requestAnimationFrame(() => requestAnimationFrame(() => (opening = false)));
        }
        if (sinceJump === null) return;
        sinceJump = "clicked";
        look(el);
      };
      scroller = el;
      sizes.observe(el);
      el.addEventListener("scroll", scrolled, { passive: true });
      for (const input of USER_INPUT) el.addEventListener(input, touched, { passive: true });
      el.addEventListener("click", clicked);
      return () => {
        el.removeEventListener("scroll", scrolled);
        for (const input of USER_INPUT) el.removeEventListener(input, touched);
        el.removeEventListener("click", clicked);
        sizes.disconnect();
        scroller = content = null;
      };
    },
    /** Follows the size of the element that holds the content now. */
    watch(el: Element | null) {
      if (el === content) return;
      if (content) sizes.unobserve(content);
      if (el) sizes.observe(el);
      content = el;
    },
    follow() {
      restart();
      scroller?.scrollTo({ top: scroller.scrollHeight, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    },
    hold() {
      following = false;
      sinceJump = "nothing";
    },
    heldBy(): ReturnType<ChatPlace["heldBy"]> {
      if (following) return "end";
      return sinceJump === "nothing" ? "jump" : "user";
    },
  };
}

/**
 * Keeps `scroller` at its bottom as its size and its content's size change, until the user scrolls up.
 * Scrolling down to the bottom follows again, and so does a new `resetKey`, for example another chat.
 */
export function useStickToBottom(scroller: RefObject<HTMLElement | null>, resetKey: string): ChatScroll & ChatPlace {
  const [follower] = useState(createFollower);

  useLayoutEffect(() => (scroller.current ? follower.attach(scroller.current) : undefined), [scroller, follower]);
  useLayoutEffect(() => follower.watch(scroller.current?.firstElementChild ?? null));
  useLayoutEffect(() => follower.restart(), [follower, resetKey]);
  return follower;
}
