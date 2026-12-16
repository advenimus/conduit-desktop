import { Fragment, useLayoutEffect, useRef, useState, type AnimationEvent, type HTMLAttributes } from "react";
import { cx } from "./cx";

/**
 * While it plays, the text is a box of its own that clips and ends in its own ellipsis, so the ellipsis
 * fades with the old text; top-aligned, it keeps the line's height. Positioned, it also holds and clips the
 * screen-reader copy of the new text, which would otherwise sit past the old text's end and widen whatever
 * scrolls around the title.
 */
const PLAYING = "relative inline-block max-w-full truncate align-top";

/** From the first word's start to the last one's: the new text reads in left to right, well inside half a second in all. */
const WORDS_SPREAD_MS = 120;
const WORD_STEP_MAX_MS = 30;

export interface RevealTextProps extends HTMLAttributes<HTMLSpanElement> {
  text: string;
  /** The text was made automatically: a change to it from text that was not plays the reveal once. */
  reveal: boolean;
}

type Phase = { kind: "still" } | { kind: "out"; from: string } | { kind: "in" };

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Text that changes in place. A change to text made automatically (a chat's generated title) fades the
 * old text out, then brings the new text in word by word; any other change, the first render, and every
 * change under reduced motion swap at once. Only opacity and a mask move and the words stay inline, so the
 * line lays out and cuts to its ellipsis exactly as the plain text does once the reveal ends.
 */
export function RevealText({ text, reveal, className, style, onAnimationEnd, ...rest }: RevealTextProps) {
  const shown = useRef({ text, reveal });
  const [phase, setPhase] = useState<Phase>({ kind: "still" });

  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { text, reveal };
    if (before.text === text) return;
    setPhase(reveal && !before.reveal && !prefersReducedMotion() ? { kind: "out", from: before.text } : { kind: "still" });
  }, [text, reveal]);

  const ended = (e: AnimationEvent<HTMLSpanElement>) => {
    onAnimationEnd?.(e);
    if (phase.kind === "out") setPhase({ kind: "in" });
    else if (phase.kind === "in" && e.target === e.currentTarget.lastElementChild) setPhase({ kind: "still" });
  };

  const words = text.split(" ");
  const step = words.length > 1 ? Math.min(WORD_STEP_MAX_MS, WORDS_SPREAD_MS / (words.length - 1)) : 0;
  const delay = (i: number) => Math.round(i * step);
  // The box uncovers the line left to right as the words come in, ending with the last one, so a cut
  // title's ellipsis shows with the last words and never alone ahead of them.
  const wipe = phase.kind === "in" ? { animationDuration: `calc(var(--c-motion-close) + ${delay(words.length - 1)}ms)` } : undefined;
  return (
    <span
      data-cv-title-reveal={phase.kind === "still" ? undefined : phase.kind}
      className={cx(className, phase.kind !== "still" && PLAYING, phase.kind === "out" && "animate-title-out", phase.kind === "in" && "animate-title-wipe")}
      style={wipe ? { ...style, ...wipe } : style}
      onAnimationEnd={ended}
      {...rest}
    >
      {phase.kind === "still" && text}
      {phase.kind === "out" && (
        <>
          <span aria-hidden>{phase.from}</span>
          <span className="sr-only">{text}</span>
        </>
      )}
      {phase.kind === "in" &&
        words.map((word, i) => (
          <Fragment key={i}>
            {i > 0 && " "}
            <span className="animate-title-in" style={{ animationDelay: `${delay(i)}ms` }}>
              {word}
            </span>
          </Fragment>
        ))}
    </span>
  );
}
