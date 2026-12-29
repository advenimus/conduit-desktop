/**
 * Where the focus goes when a dialog closes. What opened it may be gone by then: the item of a menu that closed, or a
 * button in a dialog that closed with it. Every open panel says here what the focus goes back to when it closes, so the
 * way leads on from there.
 */
import { returnFocus, takesFocus, tabbables } from "./focusables";

interface Step {
  readonly element: HTMLElement;
  /** The open panel that holds it. */
  readonly panel: HTMLElement | null;
}

const openPanels = new Map<HTMLElement, () => HTMLElement | null>();

function panelOf(element: HTMLElement): HTMLElement | null {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) if (openPanels.has(node)) return node;
  return null;
}

/** Says what the focus goes back to while `panel` is open. Returns the call for when it closes. */
export function registerPanel(panel: HTMLElement, goesBackTo: () => HTMLElement | null): () => void {
  openPanels.set(panel, goesBackTo);
  return () => openPanels.delete(panel);
}

/** What has the focus now, then what each panel around it goes back to. With the focus nowhere, the panel on top stands for it. */
export function trailFrom(element: Element | null): readonly Step[] {
  const trail: Step[] = [];
  let next = element instanceof HTMLElement && element !== document.body ? element : ([...openPanels.keys()].pop() ?? null);
  while (next && !trail.some((step) => step.element === next)) {
    const panel = panelOf(next);
    trail.push({ element: next, panel });
    next = panel && (openPanels.get(panel)?.() ?? null);
  }
  return trail;
}

/** The first on the trail that is still there. */
export function endOfTrail(trail: readonly Step[]): HTMLElement | null {
  return trail.find(({ element, panel }) => element.isConnected && (panel === null || openPanels.has(panel)))?.element ?? null;
}

export function followTrail(trail: readonly Step[], leaving: HTMLElement): void {
  const target = endOfTrail(trail);
  if (target) returnFocus(target, leaving);
}

/** The button a popover hangs on: the anchor itself, or the one in it when the anchor is a box around the button. Null for a point on the page. */
export function anchorControl(anchor: HTMLElement | null): HTMLElement | null {
  if (!anchor) return null;
  return takesFocus(anchor) ? anchor : (tabbables([anchor])[0] ?? null);
}
