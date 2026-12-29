/** What the keyboard can stop on, and where it goes when that is gone from view. */
const TABBABLE = [
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "summary",
  "[tabindex]",
  "[contenteditable=true]",
].join(",");

function isShown(el: HTMLElement): boolean {
  if (typeof el.checkVisibility === "function") return el.checkVisibility({ visibilityProperty: true });
  // jsdom has no checkVisibility and no layout; computed display and visibility are enough there.
  const visibility = window.getComputedStyle(el).visibility;
  if (visibility === "hidden" || visibility === "collapse") return false;
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (window.getComputedStyle(node).display === "none") return false;
  }
  return true;
}

/** The browser stops once per radio group: on the checked radio, else on the first one. */
function oneStopPerRadioGroup(items: HTMLElement[]): HTMLElement[] {
  const groups: Array<{ form: HTMLFormElement | null; name: string; radios: HTMLInputElement[] }> = [];
  for (const el of items) {
    if (!(el instanceof HTMLInputElement) || el.type !== "radio" || !el.name) continue;
    const group = groups.find((g) => g.form === el.form && g.name === el.name);
    if (group) group.radios.push(el);
    else groups.push({ form: el.form, name: el.name, radios: [el] });
  }
  const stops = new Set(groups.map((g) => g.radios.find((r) => r.checked) ?? g.radios[0]));
  const skipped = new Set(groups.flatMap((g) => g.radios).filter((r) => !stops.has(r)));
  return items.filter((el) => !skipped.has(el as HTMLInputElement));
}

function byDocumentOrder(a: Node, b: Node): number {
  if (a === b) return 0;
  return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
}

export function tabbables(roots: readonly HTMLElement[]): HTMLElement[] {
  const found = new Set<HTMLElement>();
  for (const root of roots) {
    for (const el of root.querySelectorAll<HTMLElement>(TABBABLE)) {
      if (el.tabIndex >= 0 && !el.hasAttribute("disabled") && el.closest("[hidden], [inert]") === null && isShown(el)) found.add(el);
    }
  }
  return oneStopPerRadioGroup([...found].sort(byDocumentOrder));
}

/** Whether the item comes after the other one in the document. */
export function follows(item: HTMLElement, active: Element): boolean {
  return (active.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** Can hold the focus at all, on screen or not. */
export function takesFocus(el: HTMLElement): boolean {
  return el.matches(TABBABLE);
}

function canTakeFocus(el: HTMLElement): boolean {
  return !el.hasAttribute("disabled") && el.closest("[inert]") === null && isShown(el);
}

/** The last stop before the element in the smallest box around it that has one, else the first after it. */
function nearestStop(el: HTMLElement, leaving: HTMLElement): HTMLElement | undefined {
  for (let box = el.parentElement; box && box !== document.body; box = box.parentElement) {
    const stops = tabbables([box]).filter((stop) => stop !== el && !leaving.contains(stop));
    if (stops.length > 0) return stops.filter((stop) => !follows(stop, el)).pop() ?? stops[0];
  }
  return undefined;
}

/**
 * Puts the focus back on what opened a dialog. Some buttons only show while the pointer or the focus is on the line they
 * stand in, and are out of the page by then: the control beside them takes the focus, and if that brings the button
 * back, the button does.
 */
export function returnFocus(opener: HTMLElement, leaving: HTMLElement): void {
  if (!canTakeFocus(opener)) nearestStop(opener, leaving)?.focus();
  if (canTakeFocus(opener)) opener.focus();
}
