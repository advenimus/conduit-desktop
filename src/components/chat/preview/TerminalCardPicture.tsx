import { useLayoutEffect, useRef, useState } from "react";
import { cx } from "@conduit/design-system";
import { keepSame } from "../../../stores/keepSame";
import type { PictureLine, PictureRun } from "../../sessions/terminalPicture";
import { terminalPicture } from "../../sessions/TerminalView";
import { PictureNote } from "./PictureNote";
import { useWhileInView } from "./useWhileInView";

const RULER = "0".repeat(20);
/** Older lines run on past the top, so they fade out there instead of ending at a gap. */
const LINES_PAST_THE_TOP = 2;
/** Lines wider than the card run on into its margin, so they fade out there instead of ending in the middle of a word. */
const COLUMNS_PAST_THE_SIDE = 2;

interface Picture {
  readonly lines: readonly PictureLine[];
  /** More was printed than fits. */
  readonly overflows: boolean;
}

function Run({ run }: { run: PictureRun }) {
  const look = cx(run.bold && "font-bold", run.dim && "opacity-50", run.italic && "italic", run.underline && "underline");
  return (
    <span className={look || undefined} style={{ color: run.color, backgroundColor: run.background }}>
      {run.text}
    </span>
  );
}

function Line({ line }: { line: PictureLine }) {
  return (
    <>
      {line.map((run, i) => <Run key={i} run={run} />)}
      {"\n"}
    </>
  );
}

/**
 * A terminal in letters small enough for a card, in its own colors. Few lines start at the top. With more than
 * fit, the newest line stands whole at the bottom and the oldest fade out at the top. Lines that are too wide fade
 * out at the right.
 */
export function TerminalCardPicture({ sessionId }: { sessionId: string }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLSpanElement>(null);
  const linesRef = useRef<HTMLPreElement>(null);
  const [tooWide, setTooWide] = useState(false);
  const [picture, setPicture] = useState<Picture | null | undefined>(undefined);

  useWhileInView(boxRef, () => {
    const box = boxRef.current;
    const ruler = rulerRef.current?.getBoundingClientRect();
    if (!box || !ruler?.width || !ruler.height) return;
    const rows = Math.floor(box.clientHeight / ruler.height);
    const columns = Math.floor((box.clientWidth / ruler.width) * RULER.length);
    if (rows < 1 || columns < 1) return;
    const lines = terminalPicture(sessionId, rows + LINES_PAST_THE_TOP, columns + COLUMNS_PAST_THE_SIDE);
    setPicture((shown) => keepSame(shown, lines && { lines, overflows: lines.length > rows }));
  });

  // Measured and not counted, as some letters are two columns wide.
  useLayoutEffect(() => {
    const lines = linesRef.current;
    setTooWide(lines !== null && lines.scrollWidth > lines.clientWidth);
  }, [picture]);

  return (
    <div className={cx("relative h-full overflow-hidden font-mono text-picture text-ink", picture?.overflows && "mask-t-from-70%", tooWide && "mask-r-from-85%")}>
      <div ref={boxRef} className="absolute inset-x-3.5 inset-y-2.5">
        <span ref={rulerRef} className="invisible absolute whitespace-pre">{RULER}</span>
        {picture && (
          <pre ref={linesRef} data-overflows={picture.overflows || undefined} className={cx("absolute inset-x-0 whitespace-pre", picture.overflows ? "bottom-0" : "top-0")}>
            {picture.lines.map((line, i) => <Line key={i} line={line} />)}
          </pre>
        )}
      </div>
      {picture === null && <PictureNote />}
    </div>
  );
}
