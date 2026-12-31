import { useLayoutEffect, useRef, type RefObject } from "react";

/** A message in the stack moves in the time one takes to arrive. */
export const TOAST_SLIDE = "transition-[translate] duration-(--c-motion-open)";

/** How far a message's foot is from the foot of the stack. Unlike its place on screen, no running animation changes it. */
const heightAbove = (stack: HTMLElement, card: HTMLElement) => stack.offsetHeight - card.offsetTop - card.offsetHeight;

/**
 * The stack grows from its foot, so a message that comes or goes moves the ones above it. They slide to their new
 * place: each is put back where it was, without a transition, and let go. `translate` leaves `transform` to the
 * animations a message comes and goes by.
 */
export function useStackSlide(stackRef: RefObject<HTMLElement | null>): void {
  const before = useRef<ReadonlyMap<Element, number>>(new Map());

  useLayoutEffect(() => {
    const stack = stackRef.current;
    const cards = stack ? ([...stack.children] as HTMLElement[]) : [];
    const now = new Map(cards.map((card) => [card as Element, heightAbove(stack as HTMLElement, card)]));
    const moved = cards.filter((card) => before.current.has(card) && before.current.get(card) !== now.get(card));
    for (const card of moved) {
      card.style.transitionProperty = "none";
      card.style.translate = `0 ${(now.get(card) ?? 0) - (before.current.get(card) ?? 0)}px`;
    }
    before.current = now;
    if (moved.length === 0) return;
    // Reading a size makes the browser take the old place as the start.
    void stack?.offsetHeight;
    for (const card of moved) {
      card.style.transitionProperty = "";
      card.style.translate = "";
    }
  });
}
