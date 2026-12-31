/**
 * The live pictures in session cards. Every card in view refreshes on one shared timer, which stops
 * when no card is in view or the window is hidden, and waits while a dialog covers the page, so many open cards cost little.
 * A remote desktop's own view says here whether it can be seen; out of sight, only a card brings its picture.
 */

import { isDialogOpen } from "./dialogPresence";
import { invoke } from "./electron";
import { isElementShown } from "./terminalDisplay";

export const PREVIEW_INTERVAL_MS = 1_000;

const watchers = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function tick(): void {
  if (document.hidden || isDialogOpen()) return;
  for (const refresh of watchers) refresh();
}

/** Calls `refresh` now and once per tick until the returned function is called. */
export function watchPreview(refresh: () => void): () => void {
  watchers.add(refresh);
  timer ??= setInterval(tick, PREVIEW_INTERVAL_MS);
  if (!document.hidden) refresh();
  return () => {
    watchers.delete(refresh);
    if (watchers.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export function activePreviewTimers(): number {
  return timer === null ? 0 : 1;
}

/** The size that fits a width x height screen inside the box, never larger than the screen. */
export function fitWithin(width: number, height: number, maxWidth: number, maxHeight: number): { width: number; height: number } {
  if (width <= 0 || height <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** The middle part of a screen, in its own pixels, that fills the box when drawn to its size. Null while either has no size. */
export function coverCrop(width: number, height: number, boxWidth: number, boxHeight: number): { x: number; y: number; width: number; height: number } | null {
  if (width <= 0 || height <= 0 || boxWidth <= 0 || boxHeight <= 0) return null;
  const scale = Math.max(boxWidth / width, boxHeight / height);
  const [cropWidth, cropHeight] = [boxWidth / scale, boxHeight / scale];
  return { x: (width - cropWidth) / 2, y: (height - cropHeight) / 2, width: cropWidth, height: cropHeight };
}

/** Tells the main process whether a remote desktop's own view can be seen, until the returned function is called. */
export function reportOnScreen(protocol: "rdp" | "vnc", sessionId: string, view: HTMLElement): () => void {
  const tell = (command: string, args = {}) => {
    invoke(`${protocol}_${command}`, { sessionId, ...args }).catch((err) => console.warn(`[${protocol}] ${command} failed`, err));
  };
  let reported: boolean | null = null;
  const report = (onScreen: boolean) => {
    if (onScreen === reported) return;
    reported = onScreen;
    tell("set_on_screen", { onScreen });
  };
  const check = () => report(isElementShown(view));
  check();
  // A view that opens out of sight has an empty canvas, so its card needs a picture even if the screen never changes.
  if (!reported) tell("request_frame");
  const observer = new ResizeObserver(check);
  observer.observe(view);
  return () => {
    observer.disconnect();
    report(false);
  };
}

/** The canvas a session's full view draws its remote screen into (RDP and VNC), if it is open. */
export function screenCanvas(sessionId: string): HTMLCanvasElement | null {
  const host = document.querySelector(`[data-cv-session-screen="${CSS.escape(sessionId)}"]`);
  if (!host) return null;
  return host instanceof HTMLCanvasElement ? host : host.querySelector("canvas");
}
