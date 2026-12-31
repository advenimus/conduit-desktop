import { Fragment, type ReactNode } from "react";
import { CodeBlock } from "../components/CodeBlock/CodeBlock";
import { InlineCode } from "../components/Text/Text";

/** The few marks a part's notes use: a heading, a paragraph, a list, a code block, `code` and **strong** words. */
export type NoteBlock =
  | { kind: "heading"; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; items: readonly string[] }
  | { kind: "code"; text: string };

const FENCE = "```";

export function parseNotes(source: string): readonly NoteBlock[] {
  const parts = source.replace(/\r\n/g, "\n").split(new RegExp(`^${FENCE}.*$`, "m"));
  return parts.flatMap((part, index): NoteBlock[] => {
    if (index % 2 === 1) return [{ kind: "code", text: part.replace(/^\n|\n$/g, "") }];
    return part
      .split(/\n{2,}/)
      .map((block) => block.trim())
      .filter(Boolean)
      .flatMap((block): NoteBlock[] => {
        // The page already shows the part's name.
        if (/^# /.test(block)) return [];
        if (/^#+ /.test(block)) return [{ kind: "heading", text: block.replace(/^#+ /, "") }];
        if (/^- /.test(block)) return [{ kind: "list", items: block.split(/\n(?=- )/).map((item) => item.replace(/^- /, "").replace(/\s*\n\s*/g, " ")) }];
        return [{ kind: "paragraph", text: block.replace(/\s*\n\s*/g, " ") }];
      });
  });
}

function inline(text: string): ReactNode {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((piece, index) => {
    if (piece.startsWith("`")) return <InlineCode key={index}>{piece.slice(1, -1)}</InlineCode>;
    if (piece.startsWith("**")) {
      return (
        <strong key={index} className="font-semibold text-ink">
          {piece.slice(2, -2)}
        </strong>
      );
    }
    return <Fragment key={index}>{piece}</Fragment>;
  });
}

function Block({ block }: { block: NoteBlock }) {
  switch (block.kind) {
    case "heading":
      return <h2 className="mt-3 text-heading font-semibold text-ink first:mt-0">{block.text}</h2>;
    case "code":
      return <CodeBlock>{block.text}</CodeBlock>;
    case "list":
      return (
        <ul className="flex list-disc flex-col gap-1.5 pl-4 marker:text-ink-muted">
          {block.items.map((item) => (
            <li key={item}>{inline(item)}</li>
          ))}
        </ul>
      );
    case "paragraph":
      return <p>{inline(block.text)}</p>;
  }
}

/** The notes open with what the part is, which the page already says under its title. */
function withoutOpening(blocks: readonly NoteBlock[]): readonly NoteBlock[] {
  return blocks[0]?.kind === "paragraph" ? blocks.slice(1) : blocks;
}

/** What <Name>.md says about when to use the part. */
export function Notes({ source }: { source: string }) {
  return (
    <div data-catalogue-notes="" className="allow-select flex max-w-content flex-col gap-2.5 text-body text-ink-secondary">
      {withoutOpening(parseNotes(source)).map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </div>
  );
}
