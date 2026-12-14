import type { ComponentPropsWithoutRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import MarkdownImage from "../../markdown/MarkdownImage";
import CodeBlockCopy from "../../chat/CodeBlockCopy";

/** A wide table scrolls sideways in its own box; its cells break at spaces, not inside words. */
function ScrollingTable({ node: _node, ...rest }: ComponentPropsWithoutRef<"table"> & { node?: unknown }) {
  return (
    <div data-cv-table-scroll="" className="overflow-x-auto">
      <table {...rest} className="wrap-normal" />
    </div>
  );
}

const components = { img: MarkdownImage, pre: CodeBlockCopy, table: ScrollingTable };

const PROSE_CLASSES =
  "prose prose-sm dark:prose-invert max-w-none prose-p:my-1 prose-pre:bg-code prose-pre:border prose-pre:border-card-border prose-code:text-link prose-headings:text-ink";

export default function TextBlock({ content, className = "" }: { content: string; className?: string }) {
  if (!content.trim()) return null;
  return (
    <div className={`${PROSE_CLASSES} min-w-0 wrap-anywhere ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{content}</ReactMarkdown>
    </div>
  );
}
