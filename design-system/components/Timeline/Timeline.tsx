import type { ComponentPropsWithRef, MouseEventHandler, ReactNode } from "react";
import { cx } from "../shared/cx";
import { ListRow } from "../ListRow/ListRow";

/** What happened, one thing after the other, held together by a thin line. An ordered list. */
export function Timeline({ className, ...rest }: ComponentPropsWithRef<"ol">) {
  return <ol className={cx("min-w-0", className)} {...rest} />;
}

export interface TimelineItemProps extends Omit<ComponentPropsWithRef<"li">, "onClick"> {
  /** What was done, in plain words: "Ran a command". */
  children: ReactNode;
  /** What it was done to, such as an entry's name. It stands out from the words before it. */
  subject?: ReactNode;
  /** Quiet words after it, such as the vault's name. They give way first, and leave when only a few letters would be left. */
  place?: ReactNode;
  /** How it ended, when that is worth saying: a StatusText. */
  outcome?: ReactNode;
  /** When. */
  time: ReactNode;
  /** Makes the whole line a button. */
  onClick?: MouseEventHandler<HTMLButtonElement>;
}

// The ring is an odd 7px and the line 1px, so the line runs through its exact middle. It leaves 3px free around each ring.
const LINE = "not-last:after:pointer-events-none not-last:after:absolute not-last:after:top-6.25 not-last:after:-bottom-3 not-last:after:left-3.75 not-last:after:w-px not-last:after:bg-line not-last:after:forced-colors:bg-[CanvasText]";

// Takes the room the words leave. With less than its basis it moves to a second line, which the first one hides,
// so there is never a vault's name of two letters.
const PLACE = "max-w-max min-w-0 grow basis-16 truncate pl-2 text-meta font-normal text-ink-muted";

// Without room for both, each is sure of half the line, and what one leaves goes to the other. So short words stay
// whole and a long subject ends in dots, and the words are cut only when they alone take more than half.
const WORDS_AND_SUBJECT = "grid max-w-full grid-cols-[minmax(0,max-content)_minmax(0,max-content)] items-baseline";

function Ring() {
  return (
    <span aria-hidden="true" className="flex p-1">
      <span className="size-1.75 rounded-full border-[1.5px] border-ink-muted" />
    </span>
  );
}

/** One thing that happened: a 38px line with a small ring. */
export function TimelineItem({ children, subject, place, outcome, time, onClick, className, ...rest }: TimelineItemProps) {
  return (
    <li className={cx("relative min-w-0", LINE, className)} {...rest}>
      <ListRow
        size="lg"
        leading={<Ring />}
        onClick={onClick}
        meta={
          <>
            {outcome}
            {time}
          </>
        }
      >
        <span className="flex h-lh flex-wrap items-baseline overflow-hidden">
          <span className={WORDS_AND_SUBJECT}>
            <span className="truncate font-normal text-ink-secondary">{children}</span>
            {subject && <span className="overflow-hidden text-ellipsis whitespace-pre"> {subject}</span>}
          </span>
          {place && <span className={PLACE}> {place}</span>}
        </span>
      </ListRow>
    </li>
  );
}
