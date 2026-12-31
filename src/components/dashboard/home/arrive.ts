import { createContext, useContext, useEffect, useState, type CSSProperties } from "react";
import { useVaultStore } from "../../../stores/vaultStore";

/** How long the sections wait for their first facts. They are read from this device, so they nearly always come sooner. */
const FACTS_WAIT_MS = 300;

/**
 * For a block that stands right under the page's title. The blocks come in one after the other. Counting the
 * siblings leaves no pause for a section that has nothing to show.
 */
const ARRIVE = {
  className: "animate-arrive",
  style: { "--arrive-order": "calc(sibling-index() - 2)" } as CSSProperties,
} as const;
const STILL = { className: undefined, style: undefined } as const;

export const arriveProps = (arriving: boolean) => (arriving ? ARRIVE : STILL);

/** Whether this showing of Home brings its blocks in. */
export const Arriving = createContext(true);

export const useArrive = () => arriveProps(useContext(Arriving));

/** The open vaults Home has already come in for. */
let cameInFor: ReadonlySet<string> = new Set();

export function resetArrivals(): void {
  cameInFor = new Set();
}

// A vault that locks or closes is new again when it next opens.
useVaultStore.subscribe((state, prev) => {
  if (state.openVaults === prev.openVaults) return;
  const unlocked = new Set(state.openVaults.filter((v) => v.unlocked).map((v) => v.id));
  cameInFor = new Set([...cameInFor].filter((id) => unlocked.has(id)));
});

/**
 * Home comes in once for each time a vault is opened or the app starts, not on every return to its tab. The
 * browser starts an animation again when a hidden page is shown, so a page that has come in drops it once it
 * is out of sight. `onScreen`: the blocks are there to be seen.
 */
export function useArriving(vaultIds: readonly string[], active: boolean, onScreen: boolean): boolean {
  const fresh = vaultIds.some((id) => !cameInFor.has(id));
  const [playing, setPlaying] = useState(false);
  const ids = vaultIds.join("\n");
  useEffect(() => {
    if (!active) setPlaying(false);
    else if (onScreen && fresh) {
      cameInFor = new Set([...cameInFor, ...ids.split("\n")]);
      setPlaying(true);
    }
  }, [active, onScreen, fresh, ids]);
  return fresh || playing;
}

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
