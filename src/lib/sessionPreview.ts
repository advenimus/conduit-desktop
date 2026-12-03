/**
 * The live pictures in session cards. Every card in view refreshes on one shared timer, which stops
 * when no card is in view or the window is hidden, so many open cards cost little.
 */

export const PREVIEW_INTERVAL_MS = 1_000;

const watchers = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function tick(): void {
  if (document.hidden) return;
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

/** The canvas a session's full view draws its remote screen into (RDP and VNC), if it is open. */
export function screenCanvas(sessionId: string): HTMLCanvasElement | null {
  const host = document.querySelector(`[data-cv-session-screen="${CSS.escape(sessionId)}"]`);
  if (!host) return null;
  return host instanceof HTMLCanvasElement ? host : host.querySelector("canvas");
}
