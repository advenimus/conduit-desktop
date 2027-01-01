import { useCallback, useRef, type MouseEvent, type ReactNode } from "react";

const QUIET_MS = 500;

type Place = { id: string; rect: DOMRect };
type Row = { id: string; places: Place[]; quietUntil: number };

// One set per renderer. Tool rows and end cards can replace one another, and the notice
// window has its own coordinates. Keep only the places of departed buttons, never the nodes.
const rows = new Map<HTMLElement, Row>();
let left: (Place & { until: number })[] = [];

function placesOf(node: HTMLElement, id: string): Place[] {
  return [...node.querySelectorAll("button")]
    .map((button) => ({ id, rect: button.getBoundingClientRect() }))
    .filter(({ rect }) => rect.width > 0 && rect.height > 0);
}

function overlaps(a: DOMRect, b: DOMRect) {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

function remember(places: Place[], now: number) {
  for (const place of places) left.push({ ...place, until: now + QUIET_MS });
}

// Take all the old positions before comparing any new ones. An arrival can push a
// still-pending question away, and a fold or slide can finish after React's commit.
function measure() {
  const now = performance.now();
  left = left.filter((p) => p.until > now);
  const moved: Row[] = [];
  for (const [node, row] of rows) {
    const next = placesOf(node, row.id);
    const same = next.length === row.places.length && next.every(({ rect }, i) => {
      const old = row.places[i].rect;
      return old.x === rect.x && old.y === rect.y && old.width === rect.width && old.height === rect.height;
    });
    if (same) continue;
    remember(row.places, now);
    row.places = next;
    moved.push(row);
  }
  return moved;
}

function replaces(row: Row, places: Place[]) {
  return row.places.some(({ rect }) => places.some((p) => p.id !== row.id && overlaps(rect, p.rect)));
}

// Guard from the moment the buttons land. A later press can discover a move that
// had no layout notification, but must not restart the clock on every attempt.
function layoutChanged() {
  const moved = measure();
  if (!moved.length) return;
  // A dialog can also arrive over a card that stays where it is.
  const standing = [...rows.values()].flatMap((row) => row.places);
  for (const row of moved) {
    if (replaces(row, left) || replaces(row, standing)) row.quietUntil = performance.now() + QUIET_MS;
  }
}

function track(node: HTMLElement, id: string) {
  const movement = ["scroll", "transitionend", "animationend", "resize"];
  if (rows.size === 0) for (const event of movement) window.addEventListener(event, layoutChanged, true);
  // Splitting a pane or wrapping a title can move answers without a window resize.
  const size = new ResizeObserver(layoutChanged);
  size.observe(node.closest('[role="group"], [role="dialog"], [data-toast]') ?? node.parentElement!);
  rows.set(node, { id, places: [], quietUntil: 0 });
  layoutChanged();
  return () => {
    size.disconnect();
    // A layout change may not have fired a scroll or resize. The ref still has its buttons here.
    measure();
    const row = rows.get(node)!;
    remember(row.places, performance.now());
    rows.delete(node);
    if (rows.size === 0) for (const event of movement) window.removeEventListener(event, layoutChanged, true);
  };
}

/** Guard the start as well as the end of a press. Keyboard and assistive clicks have no click count. */
export function useQuestionActions(id: string | undefined) {
  const ref = useCallback((node: HTMLDivElement | null) => {
    if (node && id !== undefined) return track(node, id);
  }, [id]);
  const blocked = useRef(false);
  const quiet = (event: MouseEvent<HTMLElement>) => {
    measure();
    const row = rows.get(event.currentTarget)!;
    // A dialog can disappear from over a stationary card, exposing its buttons.
    return row.quietUntil > performance.now() || replaces(row, left);
  };
  const press = (event: MouseEvent<HTMLElement>) => {
    blocked.current = quiet(event);
    if (blocked.current) event.preventDefault();
  };
  const click = (event: MouseEvent<HTMLElement>) => {
    if (event.detail === 0) return;
    if (blocked.current || event.detail > 1 || quiet(event)) {
      event.preventDefault();
      event.stopPropagation();
    }
    blocked.current = false;
  };
  return id === undefined ? {} : { ref, onPointerDownCapture: press, onClickCapture: click };
}

export function QuestionActions({ id, children }: { id: string; children: ReactNode }) {
  return <div className="contents" {...useQuestionActions(id)}>{children}</div>;
}
