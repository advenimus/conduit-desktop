import { useEffect, useRef, type UIEventHandler } from "react";

const IDLE_MS = 800;
const FADE_MS = 1000;

/**
 * For a scroller with the class `scrollbar-autohide`: its bar shows while it scrolls and then fades out. Set
 * `--sb-opacity` to 0 on the scroller's child, or everything in it is styled again on each frame of the fade.
 */
export function useFadingScrollbar(): UIEventHandler<HTMLElement> {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const frame = useRef(0);
  const stop = () => {
    clearTimeout(timer.current);
    cancelAnimationFrame(frame.current);
  };
  useEffect(() => stop, []);

  return ({ currentTarget: scroller }) => {
    stop();
    scroller.style.setProperty("--sb-opacity", "1");
    timer.current = setTimeout(() => {
      const startedAt = performance.now();
      const step = (now: number) => {
        const left = Math.max(0, 1 - (now - startedAt) / FADE_MS);
        scroller.style.setProperty("--sb-opacity", String(left));
        if (left > 0) frame.current = requestAnimationFrame(step);
      };
      frame.current = requestAnimationFrame(step);
    }, IDLE_MS);
  };
}
