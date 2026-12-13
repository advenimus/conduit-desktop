import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import MarkdownImage from "../../markdown/MarkdownImage";

const components = { img: MarkdownImage };

const PROSE_CLASSES =
  "prose prose-sm dark:prose-invert max-w-none prose-p:my-1 prose-pre:bg-code prose-pre:border prose-pre:border-card-border prose-code:text-link prose-headings:text-ink";

export default function TextBlock({ content, className = "" }: { content: string; className?: string }) {
  if (!content.trim()) return null;
  return (
    <div className={`${PROSE_CLASSES} break-words overflow-hidden ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{content}</ReactMarkdown>
    </div>
  );
}
