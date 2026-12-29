import { Fragment, memo, type ComponentPropsWithoutRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cx } from "@conduit/design-system";
import MarkdownImage from "../../markdown/MarkdownImage";
import CodeBlockCopy from "../../chat/CodeBlockCopy";
import { useArrival } from "../../chat/useArrival";
import { markdownPieces } from "./markdownPieces";

/** A cell this short, such as a server's name or "96 days", is read as one word. */
const SHORT_CELL = 24;

interface Written {
  value?: string;
  children?: readonly Written[];
}

const textOf = (node: Written): string => (node.value ?? "") + (node.children ?? []).map(textOf).join("");

/**
 * A short cell stays on one line, and a long one keeps room for a few words. Numbers line up; in a name the wide digits
 * would pull "web-01" apart.
 */
function cellLook(node: unknown): string {
  const text = textOf((node ?? {}) as Written).trim();
  return cx(text.length <= SHORT_CELL ? "whitespace-nowrap" : "min-w-40", /^\W*\d/.test(text) && "tabular-nums");
}

function HeadCell({ node, ...rest }: ComponentPropsWithoutRef<"th"> & { node?: unknown }) {
  return <th {...rest} className={cellLook(node)} />;
}

function Cell({ node, ...rest }: ComponentPropsWithoutRef<"td"> & { node?: unknown }) {
  return <td {...rest} className={cellLook(node)} />;
}

/** A wide table scrolls sideways in its own box; its cells break at spaces, not inside words. */
function ScrollingTable({ node: _node, ...rest }: ComponentPropsWithoutRef<"table"> & { node?: unknown }) {
  return (
    <div data-cv-table-scroll="" className="overflow-x-auto">
      <table {...rest} className="wrap-normal" />
    </div>
  );
}

const components = { img: MarkdownImage, pre: CodeBlockCopy, table: ScrollingTable, th: HeadCell, td: Cell };
const REMARK_PLUGINS = [remarkGfm];

// Everything inside is drawn by styles/components/prose.css. The first and last piece take no margin, also a table or a code block with one of its own.
const PROSE_CLASSES = "cv-prose min-w-0 text-body wrap-anywhere [&>:first-child]:mt-0 [&>:last-child]:mb-0";

const Piece = memo(function Piece({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={components}>{text}</ReactMarkdown>;
});

/**
 * Markdown from the agent; `quiet` draws it muted, for thinking, and `arrives` lets it rise into place as it is
 * first drawn. While its text comes in only the last piece is parsed again. The pieces sit side by side with a line
 * break between, the same HTML as the text parsed whole.
 */
export default memo(function TextBlock({ content, quiet = false, arrives = false }: { content: string; quiet?: boolean; arrives?: boolean }) {
  const arrival = useArrival(arrives);
  if (!content.trim()) return null;
  return (
    <div data-quiet={quiet ? "" : undefined} className={cx(PROSE_CLASSES, quiet ? "text-ink-muted" : "text-ink", arrival.className)} onAnimationEnd={arrival.onAnimationEnd}>
      {markdownPieces(content).map((text, i) => (
        <Fragment key={i}>
          {i > 0 && "\n"}
          <Piece text={text} />
        </Fragment>
      ))}
    </div>
  );
});
