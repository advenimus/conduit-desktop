import { INLINE_CODE_CLASSES } from "./inlineCodeClasses";

export const MARKDOWN_PROSE_CLASSES = [
  "prose prose-sm dark:prose-invert max-w-none text-body",
  // Headings
  "prose-headings:text-ink prose-headings:font-semibold prose-h1:text-title prose-h1:mb-2 prose-h1:mt-0",
  "prose-h2:text-heading prose-h2:mt-4 prose-h2:mb-2 prose-h3:text-body prose-h3:mt-4 prose-h3:mb-1",
  // Paragraphs & lists
  "prose-p:my-2 prose-p:text-ink-secondary",
  "prose-li:text-ink-secondary prose-ul:my-2 prose-ol:my-2",
  "prose-li:marker:text-ink-muted",
  // Tables
  "prose-table:text-body",
  "prose-th:border-b prose-th:border-divider prose-th:p-2 prose-th:text-left prose-th:font-semibold prose-th:text-ink",
  "prose-td:border-b prose-td:border-divider prose-td:p-2 prose-td:text-ink-secondary",
  // Code
  "prose-pre:bg-code prose-pre:rounded-md prose-pre:text-ink-secondary",
  "prose-code:text-meta",
  INLINE_CODE_CLASSES,
  // Strong / links
  "prose-strong:text-ink prose-strong:font-semibold",
  "prose-a:text-link hover:prose-a:text-link-hover prose-a:no-underline hover:prose-a:underline",
  // Blockquotes
  "prose-blockquote:border-divider prose-blockquote:font-normal prose-blockquote:text-ink-muted prose-blockquote:not-italic",
  // Horizontal rule
  "prose-hr:border-divider",
].join(" ");
