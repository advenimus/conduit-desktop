/** The person asked their system for less motion. For what a script moves; the motion tokens are 0 by themselves then. */
export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
