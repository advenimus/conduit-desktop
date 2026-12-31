import type { AnimationEvent, CSSProperties } from "react";
import { prefersReducedMotion } from "@conduit/design-system";

/** The box an answered card leaves: how high it stood and the space around it. */
export interface Fold {
  height: number;
  above: string;
  below: string;
}

/**
 * Read while the card is still on the page. Null where there is nothing to watch: less motion asked for, the window
 * or the chat not shown. Then nothing plays later either, when the chat comes back.
 */
export function foldFrom(card: Element | null): Fold | null {
  if (!card || prefersReducedMotion() || document.visibilityState === "hidden") return null;
  const { height } = card.getBoundingClientRect();
  if (height === 0) return null;
  const { marginTop, marginBottom } = window.getComputedStyle(card);
  return { height, above: marginTop, below: marginBottom };
}

/** What the element that takes the card's place gets; `done` once it has folded. */
export function folding(fold: Fold, done: () => void) {
  return {
    style: { "--fold-height": `${fold.height}px`, "--fold-above": fold.above, "--fold-below": fold.below } as CSSProperties,
    onAnimationEnd: (e: AnimationEvent) => {
      if (e.target === e.currentTarget) done();
    },
  };
}
