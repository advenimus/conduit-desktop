/** A tab's left and right edge in the row's scroll content, in px. */
export interface TabSpan {
  readonly start: number;
  readonly end: number;
}

export interface RowScroll {
  readonly current: number;
  /** All the width there is for the row. It must not depend on the tabs, or the row chases its own width. */
  readonly viewport: number;
  /** The row's own padding, kept between the row's edge and the first whole tab. */
  readonly inset: number;
}

/** Layout rounds widths and scroll offsets, so a tab that misses by less than this is whole. */
const ROUNDING_PX = 1;

/** The width of the fade at a cut edge (useOverflowFade). */
const FADE_PX = 16;

/** How much of the tab before the first whole one shows at a scrolled row's start: more than the 16px fade, so the fade lands on a tab. */
export const START_PEEK_PX = 24;

const contentWidth = (spans: readonly TabSpan[], inset: number) => (spans[spans.length - 1]?.end ?? 0) + inset;

const allFit = (spans: readonly TabSpan[], { viewport, inset }: RowScroll) => contentWidth(spans, inset) <= viewport + ROUNDING_PX;

/** Layout rounds each width to a 64th of a pixel, so a row that misses its room by less than this still fits it. */
const FIT_SLACK_PX = 0.25;

export interface FailedWords {
  /** What the names lack now to show as whole as they ever do. */
  readonly cut: number;
  /** What the word of each failed tab adds to its tab: its own width and the gap before it. */
  readonly words: readonly number[];
  /** Whether the words show in the measured row, so that its spans hold them. */
  readonly shown: boolean;
}

/**
 * Whether the row has room for the word of every failed tab without cutting a name. It adds them up from the row as it is
 * without any, so the answer is the same before the words show and after.
 */
export function wordsFit(spans: readonly TabSpan[], { viewport, inset }: RowScroll, { cut, words, shown }: FailedWords): boolean {
  if (words.length === 0) return false;
  const added = words.reduce((sum, width) => sum + width, 0);
  const bare = contentWidth(spans, inset) + cut - (shown ? added : 0);
  return bare + added <= viewport + FIT_SLACK_PX;
}

/** Whether a tab shows whole with the row scrolled to `offset`. */
export const isWhole = (span: TabSpan, offset: number, { viewport, inset }: RowScroll) =>
  offset <= span.start - inset + ROUNDING_PX && offset + viewport >= span.end + inset - ROUNDING_PX;

/**
 * Where an overflowing tab row rests: the active tab whole, and the row either at its start or showing
 * the last START_PEEK_PX of the tab before the first whole one, moving as little as it can. Near the end
 * that can be further than the row scrolls by itself (roomAfter). A tab wider than the row shows from its start.
 */
export function revealOffset(spans: readonly TabSpan[], active: number, row: RowScroll): number {
  if (allFit(spans, row)) return 0;
  const span = spans[active];
  if (!span) return row.current;
  const peeks = spans.slice(0, -1).map((s) => Math.max(0, s.end - START_PEEK_PX));
  const resting = [...new Set([0, ...peeks])].filter((o) => isWhole(span, o, row));
  if (resting.length > 0) {
    return resting.reduce((best, o) => (Math.abs(o - row.current) < Math.abs(best - row.current) ? o : best));
  }
  return Math.min(Math.max(0, span.start - row.inset), contentWidth(spans, row.inset) - row.viewport);
}

/** The empty room past the last tab with the row scrolled to `offset`: the track is that much narrower, so it ends where the tabs end. */
export function roomAfter(spans: readonly TabSpan[], offset: number, row: RowScroll): number {
  return allFit(spans, row) ? 0 : Math.max(0, offset + row.viewport - contentWidth(spans, row.inset));
}

/**
 * What each cut name gets of the empty room past the last tab: `wants` is what it lacks, 0 for a tab that is not to grow.
 * All get the same until they are whole, and the open tab no more than the others, so going from one to the next moves none.
 */
export function shareRoom(wants: readonly number[], room: number): number[] {
  const shortestFirst = wants.flatMap((want, i) => (want > 0 ? [i] : [])).sort((a, b) => wants[a] - wants[b]);
  const shares = wants.map(() => 0);
  let left = room;
  shortestFirst.forEach((tab, done) => {
    shares[tab] = Math.min(wants[tab], left / (shortestFirst.length - done));
    left -= shares[tab];
  });
  return shares;
}

/** The shortest scroll that shows a tab clear of the fades at both ends. */
export function offsetClearOfFades(spans: readonly TabSpan[], tab: number, row: RowScroll): number {
  const span = spans[tab];
  if (!span || allFit(spans, row)) return row.current;
  const most = span.start - FADE_PX;
  const least = Math.min(span.end + FADE_PX - row.viewport, most);
  const furthest = Math.max(row.current, contentWidth(spans, row.inset) - row.viewport);
  return Math.min(Math.max(0, Math.min(Math.max(row.current, least), most)), furthest);
}

/**
 * Which tabs the row's start edge leaves mostly hidden at `scrollLeft` (less than half showing), as the
 * START_PEEK_PX tail a resting row shows is. Such a tab is a cue that more tabs lie that way: its tail
 * would otherwise be loose letters or a lone close button for a tab whose name is out of sight.
 */
export function peekingAtStart(spans: readonly TabSpan[], scrollLeft: number): boolean[] {
  return spans.map((s) => s.start < scrollLeft && s.end > scrollLeft && s.end - scrollLeft < (s.end - s.start) / 2);
}
