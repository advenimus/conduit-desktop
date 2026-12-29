import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { prefersReducedMotion } from "@conduit/design-system";

/** The time of --c-motion-slide, after which the step that slid out makes way for the next one. */
const SLIDE_MS = 200;
const SLIDE_PX = 8;

const TRANSITION = "transform var(--c-motion-slide) var(--c-ease-out), opacity var(--c-motion-slide) var(--c-ease-out)";

/** Where the step that is leaving goes: 0 while a step stands still. */
type Shift = -1 | 0 | 1;

/**
 * Slides one step out and the next one in. A new step asked for while one slides is left out, so the
 * buttons need no `disabled` for it, which would take the keyboard off them. With reduced motion the next step is there at once.
 */
export function useStepSlide(step: number, onStep: (next: number) => void): { goTo: (next: number) => void; slideStyle: CSSProperties } {
  const [shift, setShift] = useState<Shift>(0);
  const pending = useRef<{ timer?: ReturnType<typeof setTimeout>; frame?: number }>({});

  useEffect(() => {
    const waiting = pending.current;
    return () => {
      clearTimeout(waiting.timer);
      if (waiting.frame !== undefined) cancelAnimationFrame(waiting.frame);
    };
  }, []);

  const goTo = useCallback(
    (next: number) => {
      if (shift !== 0 || next === step) return;
      if (prefersReducedMotion()) {
        onStep(next);
        return;
      }
      setShift(next > step ? -1 : 1);
      pending.current.timer = setTimeout(() => {
        onStep(next);
        pending.current.frame = requestAnimationFrame(() => setShift(0));
      }, SLIDE_MS);
    },
    [shift, step, onStep],
  );

  return { goTo, slideStyle: { transform: `translateX(${shift * SLIDE_PX}px)`, opacity: shift === 0 ? 1 : 0, transition: TRANSITION } };
}
