import { Fragment } from "react";
import { InlineCode } from "../ui";

/** The text with each `backticked` run drawn as code, so a command reads as one and no backtick shows. */
export default function WithCode({ text }: { text: string }) {
  return (
    <>
      {text.split("`").map((part, i) => (i % 2 === 1 ? <InlineCode key={i} className="text-meta">{part}</InlineCode> : <Fragment key={i}>{part}</Fragment>))}
    </>
  );
}
