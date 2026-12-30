/** Where a plate stands in the window, in px. */
export type Place = Pick<DOMRect, "left" | "width">;

/** The move that puts a plate at rest at `to` back to where the last one was, `from`. */
export function slideFrom(from: Place, to: Place): { x: number; scale: number } | null {
  if (from.width <= 0 || to.width <= 0 || (from.left === to.left && from.width === to.width)) return null;
  return { x: from.left - to.left, scale: from.width / to.width };
}

const SLIDING = "data-cv-tab-slide";
const plateIn = (tab: HTMLElement) => tab.querySelector<HTMLElement>(".cv-tab-fill");

/** Where the plate of `tab` is drawn right now, also halfway through a slide. */
export function platePlace(tab: HTMLElement): Place | null {
  return plateIn(tab)?.getBoundingClientRect() ?? null;
}

/** Ends the slide of `tab`: moving a tab in the row would otherwise play it again. */
export function endSlide(tab: HTMLElement): void {
  tab.removeAttribute(SLIDING);
}

/** Lets the plate of `tab` come from `from`, once. styles/components/tabs.css holds the time and the curve. */
export function slidePlate(tab: HTMLElement, from: Place): void {
  const plate = plateIn(tab);
  const move = plate && slideFrom(from, plate.getBoundingClientRect());
  if (!move) return;
  plate.style.setProperty("--cv-slide-x", `${move.x}px`);
  plate.style.setProperty("--cv-slide-scale", String(move.scale));
  tab.setAttribute(SLIDING, "");
}
