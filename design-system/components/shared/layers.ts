/**
 * The layer stack. One capturing keydown listener serves every open dialog and popover:
 * Escape goes to the most recently opened layer only and never reaches the one underneath (Settings
 * would otherwise close and drop unsaved edits while a sync panel stayed open), and Tab cycles inside
 * the topmost layer that traps focus. A popover on top comes right after its button for Tab, although
 * it stands at the end of the page: Tab goes from the button into it, and past its last control on to
 * what follows the button, which closes it. A layer without an Escape action still swallows the key.
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { follows, tabbables } from "./focusables";

interface LayerEntry {
  readonly escape: { readonly current: (() => void) | undefined };
  readonly tabOut: { readonly current: TabOut | undefined };
  readonly ref: RefObject<HTMLElement | null> | null;
  readonly trapFocus: boolean;
}

/** For a popover: the button it hangs on, what the focus goes back to, and what closes it when Tab leaves it. */
export interface TabOut {
  anchorRef: RefObject<HTMLElement | null>;
  goesBackTo: () => HTMLElement | null;
  onLeave: () => void;
}

export interface LayerOptions {
  ref: RefObject<HTMLElement | null>;
  onEscape?: () => void;
  trapFocus?: boolean;
  tabOut?: TabOut;
  /** False keeps the layer off the stack, for a surface that is still mounted while it closes. */
  active?: boolean;
}

let stack: readonly LayerEntry[] = [];

/**
 * Wraps at both ends. Focus on an element outside the list (a menu item with tabindex -1, or outside
 * the layers) moves to the nearest stop in document order. With a popover above the modal layer the
 * roots are not next to each other in the document, so every move is made here, not by the browser.
 */
function trapTab(e: KeyboardEvent, roots: readonly HTMLElement[]): void {
  const items = tabbables(roots);
  if (items.length === 0) {
    e.preventDefault();
    roots[0].focus();
    return;
  }
  const active = document.activeElement ?? document.body;
  const index = items.indexOf(active as HTMLElement);
  const last = items.length - 1;
  const explicit = roots.length > 1;
  let target: HTMLElement | undefined;
  if (index === -1) {
    target = e.shiftKey ? [...items].reverse().find((item) => !follows(item, active)) ?? items[last] : items.find((item) => follows(item, active)) ?? items[0];
  } else if (e.shiftKey) {
    target = index === 0 ? items[last] : explicit ? items[index - 1] : undefined;
  } else {
    target = index === last ? items[0] : explicit ? items[index + 1] : undefined;
  }
  if (!target) return;
  e.preventDefault();
  target.focus();
}

/** The next stop inside a popover, or undefined at its end. A menu's items are no stops: from one of them Tab leaves the menu. */
function nextInside(stops: readonly HTMLElement[], active: Element, backwards: boolean): HTMLElement | undefined {
  const index = stops.indexOf(active as HTMLElement);
  if (index !== -1) return stops[index + (backwards ? -1 : 1)];
  return backwards ? [...stops].reverse().find((stop) => !follows(stop, active)) : stops.find((stop) => follows(stop, active));
}

/**
 * Tab while popovers are on top. Returns the layers that are left when it moves on from the button of the last one it
 * closed, or null when it stayed inside.
 */
function tabThroughPopovers(e: KeyboardEvent): readonly LayerEntry[] | null {
  let left = stack;
  for (;;) {
    const top = left[left.length - 1];
    const tabOut = top?.tabOut.current;
    const panel = top?.ref?.current;
    const anchor = tabOut?.anchorRef.current;
    const active = document.activeElement;
    if (!tabOut || !panel || !anchor || !active) return left;
    const onAnchor = anchor.contains(active);
    if (!onAnchor && !panel.contains(active)) return left;

    const stops = tabbables([panel]);
    const next = onAnchor ? (e.shiftKey ? undefined : stops[0]) : nextInside(stops, active, e.shiftKey);
    if (next) {
      e.preventDefault();
      next.focus();
      return null;
    }
    const backToButton = e.shiftKey && !onAnchor && stops.includes(active as HTMLElement);
    if (!onAnchor) tabOut.goesBackTo()?.focus();
    tabOut.onLeave();
    if (backToButton) {
      e.preventDefault();
      return null;
    }
    left = left.slice(0, -1);
  }
}

/** The topmost trapping layer and every layer above it, as roots; empty when no layer traps. */
function trapRoots(layers: readonly LayerEntry[]): HTMLElement[] {
  for (let i = layers.length - 1; i >= 0; i--) {
    if (!layers[i].trapFocus) continue;
    return layers.slice(i).flatMap((layer) => (layer.ref?.current ? [layer.ref.current] : []));
  }
  return [];
}

function onKeyDown(e: KeyboardEvent): void {
  const top = stack[stack.length - 1];
  if (top === undefined) return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopImmediatePropagation();
    top.escape.current?.();
    return;
  }
  if (e.key !== "Tab") return;
  const layers = tabThroughPopovers(e);
  if (layers === null) return;
  const roots = trapRoots(layers);
  if (roots.length > 0) trapTab(e, roots);
}

function push(entry: LayerEntry): void {
  if (stack.length === 0) document.addEventListener("keydown", onKeyDown, true);
  stack = [...stack, entry];
}

function remove(entry: LayerEntry): void {
  stack = stack.filter((l) => l !== entry);
  if (stack.length === 0) document.removeEventListener("keydown", onKeyDown, true);
}

function useLayerEntry(ref: RefObject<HTMLElement | null> | null, onEscape: (() => void) | undefined, trapFocus: boolean, active: boolean, leave?: TabOut): void {
  const escape = useRef(onEscape);
  const tabOut = useRef(leave);
  useEffect(() => {
    escape.current = onEscape;
    tabOut.current = leave;
  });
  useLayoutEffect(() => {
    if (!active) return;
    const entry: LayerEntry = { escape, tabOut, ref, trapFocus };
    push(entry);
    return () => remove(entry);
  }, [ref, trapFocus, active]);
}

export function useLayer({ ref, onEscape, trapFocus = false, active = true, tabOut }: LayerOptions): void {
  useLayerEntry(ref, onEscape, trapFocus, active, tabOut);
}

/** Escape only, for shells that are not Dialog yet. Same contract as the sync dialogs had. */
export function useEscapeLayer(onEscape: (() => void) | undefined): void {
  useLayerEntry(null, onEscape, false, true);
}
