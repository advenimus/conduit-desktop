import { useEffect, useRef, type ReactNode } from "react";

/** Every event by which the user types, clicks, scrolls or pastes into a session view. */
export const WATCHED_EVENTS: readonly string[] = [
  "keydown", "keyup", "keypress", "beforeinput", "input",
  "compositionstart", "compositionupdate", "compositionend",
  "mousedown", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "mousemove",
  "pointerdown", "pointermove", "pointerup", "touchstart", "touchmove", "touchend",
  "wheel", "paste", "cut", "drop", "dragover",
];

/**
 * The user's own events are trusted ones; events the app sends to a view itself (the agent's input
 * relayed to a VNC screen) are not, and pass.
 */
export function stopsUserEvent(event: Pick<Event, "isTrusted">, watchOnly: boolean): boolean {
  return watchOnly && event.isTrusted;
}

/**
 * Keeps the user's keys, clicks and paste away from a session view while an agent drives it. The
 * main process refuses that input as well; this keeps the view from acting on it at all.
 */
export default function WatchOnlyGuard({ watchOnly, children }: { watchOnly: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = ref.current;
    if (!host || !watchOnly) return;
    const stop = (event: Event) => {
      if (!stopsUserEvent(event, true)) return;
      event.stopPropagation();
      event.preventDefault();
    };
    for (const type of WATCHED_EVENTS) host.addEventListener(type, stop, { capture: true });
    if (host.contains(document.activeElement)) (document.activeElement as HTMLElement | null)?.blur();
    return () => {
      for (const type of WATCHED_EVENTS) host.removeEventListener(type, stop, { capture: true });
    };
  }, [watchOnly]);

  return (
    <div ref={ref} className="flex h-full w-full min-h-0 min-w-0 flex-1" {...(watchOnly ? { "data-cv-watch-only": "" } : {})}>
      {children}
    </div>
  );
}
