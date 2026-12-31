import { useState, type AnimationEvent } from "react";

interface Arrival {
  className: string | undefined;
  onAnimationEnd: ((e: AnimationEvent) => void) | undefined;
}

/**
 * Lets an element rise into place once, when `arrives` is true as it is first drawn. The class goes again
 * afterwards, because a tab that comes back to the front would play it anew.
 */
export function useArrival(arrives: boolean): Arrival {
  const [arriving, setArriving] = useState(arrives);
  if (!arriving) return { className: undefined, onAnimationEnd: undefined };
  return {
    className: "animate-arrive",
    onAnimationEnd: (e) => {
      if (e.target === e.currentTarget) setArriving(false);
    },
  };
}
