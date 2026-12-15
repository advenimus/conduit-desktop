import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** The name keeps about twelve letters before the tags give up their words. */
export const NAME_MIN_PX = 96;

export interface TagFit {
  /** Room the name has now, from its left edge to the end of the clickable name. */
  readonly nameRoom: number;
  /** The tags' width now, words shown or not. */
  readonly tagsNow: number;
  /** The tags' width with their words. */
  readonly tagsFull: number;
  /** The name's width on one line, uncut. */
  readonly nameWidth: number;
}

/**
 * Words go only when the name would be cut with them showing and would then keep fewer than
 * NAME_MIN_PX: a short name keeps the words beside it, a long one keeps them while it still shows
 * about ten letters.
 */
export function compactTags({ nameRoom, tagsNow, tagsFull, nameWidth }: TagFit): boolean {
  const roomWithWords = nameRoom + tagsNow - tagsFull;
  return roomWithWords < Math.min(nameWidth, NAME_MIN_PX);
}

interface Refs {
  readonly toggle: RefObject<HTMLElement | null>;
  readonly title: RefObject<HTMLElement | null>;
  readonly tags: RefObject<HTMLElement | null>;
}

/**
 * Whether the name line's tags show their icons alone. The tags' full width is read while their words
 * show and kept until the set of tags (`tagKey`) changes, so the answer depends only on the widths
 * and never flips back and forth.
 */
export function useCompactTags({ toggle, title, tags }: Refs, tagKey: string, name: string): boolean {
  const [compact, setCompact] = useState(false);
  const full = useRef<{ key: string; width: number } | null>(null);

  useLayoutEffect(() => {
    if (full.current?.key !== tagKey) {
      full.current = null;
      setCompact(false);
    }
  }, [tagKey]);

  useLayoutEffect(() => {
    const toggleEl = toggle.current;
    const titleEl = title.current;
    const tagsEl = tags.current;
    if (!toggleEl || !titleEl || !tagsEl) return;
    const measure = () => {
      const tagsNow = tagsEl.getBoundingClientRect().width;
      if (full.current === null) {
        if (compact) return;
        full.current = { key: tagKey, width: tagsNow };
      }
      const padRight = parseFloat(getComputedStyle(toggleEl).paddingRight) || 0;
      const nameRoom = toggleEl.getBoundingClientRect().right - padRight - titleEl.getBoundingClientRect().left;
      const next = compactTags({ nameRoom, tagsNow, tagsFull: full.current.width, nameWidth: titleEl.scrollWidth });
      setCompact((was) => (was === next ? was : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(toggleEl);
    observer.observe(tagsEl);
    return () => observer.disconnect();
  }, [toggle, title, tags, tagKey, name, compact]);

  return compact;
}
