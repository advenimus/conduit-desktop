import { useEffect, useState, type CSSProperties } from "react";

/** How long the sections wait for their first facts. They are read from this device, so they nearly always come sooner. */
const FACTS_WAIT_MS = 300;

/**
 * For a block that stands right under the page's title. The blocks come in one after the other each time the
 * page is shown, because the browser starts an animation again when a hidden page is shown. Counting the
 * siblings leaves no pause for a section that has nothing to show.
 */
export const ARRIVE = {
  className: "animate-arrive",
  style: { "--arrive-order": "calc(sibling-index() - 2)" } as CSSProperties,
} as const;

/**
 * Whether the sections can come in: once their first facts are known, so that none pushes the others down a
 * moment later, or when those take too long. It stays true from then on.
 */
export function useFactsArrived(active: boolean, known: boolean): boolean {
  const [arrived, setArrived] = useState(known);
  useEffect(() => {
    if (arrived || !active) return;
    if (known) {
      setArrived(true);
      return;
    }
    const timer = setTimeout(() => setArrived(true), FACTS_WAIT_MS);
    return () => clearTimeout(timer);
  }, [active, known, arrived]);
  return arrived || known;
}
