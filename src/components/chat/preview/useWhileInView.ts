import { useEffect, useRef, type RefObject } from "react";
import { watchPreview } from "../../../lib/sessionPreview";

/** Runs `refresh` on the shared preview timer while the element is in view. */
export function useWhileInView(ref: RefObject<HTMLElement | null>, refresh: () => void): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let stop: (() => void) | null = null;
    const start = () => { stop ??= watchPreview(() => latest.current()); };
    const end = () => { stop?.(); stop = null; };
    if (typeof IntersectionObserver !== "function") {
      start();
      return end;
    }
    // Several changes can arrive at once, oldest first; the last one says how it is now.
    const observer = new IntersectionObserver((changes) => (changes[changes.length - 1]?.isIntersecting ? start() : end()));
    observer.observe(el);
    return () => {
      observer.disconnect();
      end();
    };
  }, [ref]);
}
