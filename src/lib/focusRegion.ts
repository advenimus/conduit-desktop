/**
 * Gives the keyboard to a part of the page when what had it is gone: the next Tab goes on from there. The part can have the
 * focus only until it loses it, so a click on it still gives the focus to nothing.
 */
export function focusRegion(region: HTMLElement): void {
  region.tabIndex = -1;
  region.addEventListener("blur", () => region.removeAttribute("tabindex"), { once: true });
  region.focus({ preventScroll: true });
}
