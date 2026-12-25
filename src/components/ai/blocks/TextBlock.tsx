import { Fragment, memo, type ComponentPropsWithoutRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import MarkdownImage from "../../markdown/MarkdownImage";
import CodeBlockCopy from "../../chat/CodeBlockCopy";
import { INLINE_CODE_CLASSES } from "../../markdown/inlineCodeClasses";
import { markdownPieces } from "./markdownPieces";

/** A wide table scrolls sideways in its own box; its cells break at spaces, not inside words. */
function ScrollingTable({ node: _node, ...rest }: ComponentPropsWithoutRef<"table"> & { node?: unknown }) {
  return (
    <div data-cv-table-scroll="" className="overflow-x-auto">
      <table {...rest} className="wrap-normal" />
    </div>
  );
}

const components = { img: MarkdownImage, pre: CodeBlockCopy, table: ScrollingTable };
const REMARK_PLUGINS = [remarkGfm];

// Prose at the body size (13/20), on the app's own ink, with headings kept to the heading step.
const PROSE_CLASSES = [
  "prose prose-sm dark:prose-invert max-w-none text-body",
  "prose-p:my-2 prose-ul:my-2 prose-ol:my-2 prose-li:my-0.5 prose-table:my-3",
  "prose-headings:mt-4 prose-headings:mb-2 prose-headings:font-semibold prose-headings:text-ink",
  "prose-h1:text-heading prose-h2:text-heading prose-h3:text-body prose-h4:text-body",
  "prose-a:text-link prose-a:no-underline hover:prose-a:underline prose-li:marker:text-ink-muted",
  "prose-blockquote:border-divider prose-blockquote:font-normal prose-blockquote:not-italic prose-hr:border-divider",
  "prose-table:text-body prose-th:text-ink prose-td:text-ink-secondary prose-code:text-meta",
  "prose-thead:border-divider prose-tr:border-divider prose-th:border-divider prose-td:border-divider",
  INLINE_CODE_CLASSES,
].join(" ");

const TONES = {
  normal: "text-ink prose-strong:text-ink",
  quiet: "text-ink-muted prose-strong:text-ink-secondary",
} as const;

const Piece = memo(function Piece({ text }: { text: string }) {
  return <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={components}>{text}</ReactMarkdown>;
});

/**
 * Markdown from the agent; `quiet` draws it muted, for thinking. While its text arrives only the last piece is
 * parsed again. The pieces sit side by side with a line break between, the same HTML as the text parsed whole.
 */
export default memo(function TextBlock({ content, quiet = false, className = "" }: { content: string; quiet?: boolean; className?: string }) {
  if (!content.trim()) return null;
  return (
    <div className={`${PROSE_CLASSES} ${TONES[quiet ? "quiet" : "normal"]} min-w-0 wrap-anywhere ${className}`}>
      {markdownPieces(content).map((text, i) => (
        <Fragment key={i}>
          {i > 0 && "\n"}
          <Piece text={text} />
        </Fragment>
      ))}
    </div>
  );
});
