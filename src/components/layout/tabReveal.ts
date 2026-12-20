/** A tab's left and right edge in the row's scroll content, in px. */
export interface TabSpan {
  readonly start: number;
  readonly end: number;
}

export interface RowScroll {
  readonly current: number;
  readonly viewport: number;
  /** The furthest the row scrolls with no room added after the last tab. */
  readonly max: number;
  /** The row's own padding, kept between the row's edge and the first whole tab. */
  readonly inset: number;
}

export interface RowRest {
  readonly offset: number;
  /** Room to add after the last tab so the row can rest at `offset`. */
  readonly extra: number;
}

const fits = (offset: number, span: TabSpan, { viewport, inset }: RowScroll) =>
  offset <= span.start - inset && offset + viewport >= span.end + inset;

/** How much of the tab before the first whole one shows at a scrolled row's start: more than the 16px fade, so the fade lands on a tab. */
export const START_PEEK_PX = 24;

/**
 * Where an overflowing tab row rests: the active tab whole, and the row either at its start or showing
 * the last START_PEEK_PX of the tab before the first whole one, moving as little as it can. Near the end
 * that can need empty room after the last tab. A tab wider than the row shows from its start.
 */
export function revealOffset(spans: readonly TabSpan[], active: number, row: RowScroll): RowRest {
  const span = spans[active];
  if (!span) return { offset: row.current, extra: 0 };
  const peeks = spans.slice(0, -1).map((s) => Math.max(0, s.end - START_PEEK_PX));
  const between = [...new Set([0, ...peeks])];
  const resting = between.filter((o) => fits(o, span, row));
  if (resting.length > 0) {
    const offset = resting.reduce((best, o) => (Math.abs(o - row.current) < Math.abs(best - row.current) ? o : best));
    return { offset, extra: Math.max(0, offset - row.max) };
  }
  return { offset: Math.min(Math.max(0, span.start - row.inset), row.max), extra: 0 };
}

/**
 * Which tabs the row's start edge leaves mostly hidden at `scrollLeft` (less than half showing), as the
 * START_PEEK_PX tail a resting row shows is. Such a tab is a cue that more tabs lie that way, not a target:
 * its tail would otherwise be a lone close button for a tab whose name is out of sight.
 */
export function peekingAtStart(spans: readonly TabSpan[], scrollLeft: number): boolean[] {
  return spans.map((s) => s.start < scrollLeft && s.end > scrollLeft && s.end - scrollLeft < (s.end - s.start) / 2);
}
