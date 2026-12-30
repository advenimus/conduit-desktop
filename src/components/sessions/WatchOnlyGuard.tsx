import { useEffect, useRef, type ReactNode } from "react";

/** Every event by which the user types, clicks, scrolls or pastes into a session view. */
export const WATCHED_EVENTS: readonly string[] = [
  "keydown", "keyup", "keypress", "beforeinput", "input",
  "compositionstart", "compositionupdate", "compositionend",
  "mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "mousemove",
  "pointerdown", "pointermove", "pointerup", "touchstart", "touchmove", "touchend",
  "wheel", "paste", "cut", "drop", "dragover",
];

const DRAG_EVENTS: ReadonlySet<string> = new Set(["pointerdown", "pointermove", "pointerup"]);

const PAGE_KEYS: ReadonlySet<string> = new Set(["PageUp", "PageDown"]);

type InputEvent = Pick<Event, "isTrusted" | "type" | "target"> & Partial<Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey">>;

/** The wheel, Shift with Page Up or Page Down, or a drag of the terminal's own scrollbar. */
function scrollsTerminal({ type, target, key = "", shiftKey, ctrlKey, altKey, metaKey }: InputEvent): boolean {
  if (type === "wheel") return true;
  if (type === "keydown") return PAGE_KEYS.has(key) && shiftKey === true && !ctrlKey && !altKey && !metaKey;
  return DRAG_EVENTS.has(type) && target instanceof Element && target.closest(".xterm .scrollbar") !== null;
}

/**
 * The user's own events are trusted ones; events the app sends to a view itself (the agent's input
 * relayed to a VNC screen) are not, and pass. In a terminal (`mayScroll`) scrolling passes too: it
 * moves the user's view only, and xterm's `disableStdin` keeps it from a full-screen program. The pointer
 * passing over is stopped only while it was pressed in the view (`heldInView`): the lines between panes
 * follow it on the document, and one could not be dragged into the pane an agent works in.
 */
export function stopsUserEvent(event: InputEvent, watchOnly: boolean, mayScroll = false, heldInView = true): boolean {
  if (!watchOnly || !event.isTrusted) return false;
  if (event.type === "pointermove" && !heldInView) return false;
  return !(mayScroll && scrollsTerminal(event));
}

interface WatchOnlyGuardProps {
  watchOnly: boolean;
  /** Scrolling this view sends nothing to the session. */
  mayScroll?: boolean;
  children: ReactNode;
}

/**
 * Keeps the user's keys, clicks and paste away from a session view while an agent drives it. The
 * main process refuses that input as well; this keeps the view from acting on it at all.
 */
export default function WatchOnlyGuard({ watchOnly, mayScroll = false, children }: WatchOnlyGuardProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = ref.current;
    if (!host || !watchOnly) return;
    let pressedInView = false;
    const press = (event: PointerEvent) => {
      pressedInView = event.target instanceof Node && host.contains(event.target);
    };
    const stop = (event: Event) => {
      const heldInView = pressedInView && event instanceof PointerEvent && event.buttons !== 0;
      if (!stopsUserEvent(event, true, mayScroll, heldInView)) return;
      event.stopPropagation();
      event.preventDefault();
    };
    window.addEventListener("pointerdown", press, { capture: true });
    for (const type of WATCHED_EVENTS) host.addEventListener(type, stop, { capture: true });
    if (host.contains(document.activeElement)) (document.activeElement as HTMLElement | null)?.blur();
    return () => {
      window.removeEventListener("pointerdown", press, { capture: true });
      for (const type of WATCHED_EVENTS) host.removeEventListener(type, stop, { capture: true });
    };
  }, [watchOnly, mayScroll]);

  return (
    <div ref={ref} className="flex h-full w-full min-h-0 min-w-0 flex-1" {...(watchOnly ? { "data-cv-watch-only": "" } : {})}>
      {children}
    </div>
  );
}
