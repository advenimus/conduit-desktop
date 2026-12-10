import { Fragment } from "react";

/** The text with each `backticked` run drawn as code, so a command reads as one and no backtick shows. */
export default function WithCode({ text }: { text: string }) {
  return (
    <>
      {text.split("`").map((part, i) =>
        i % 2 === 1 ? (
          <code key={i} className="rounded bg-well px-1 font-mono text-meta text-ink">
            {part}
          </code>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}
