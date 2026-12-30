import { INLINE_CODE_CLASSES } from "./inlineCodeClasses";

// Articles and notes read like the answers in a chat: the app's ink, the same lines, code in a quiet well.
export const MARKDOWN_PROSE_CLASSES = [
  "prose prose-sm dark:prose-invert max-w-none text-body wrap-break-word [&>:first-child]:mt-0 [&>:last-child]:mb-0",
  // Headings
  "prose-headings:text-ink prose-headings:font-semibold prose-h1:text-title prose-h1:mb-2",
  "prose-h2:text-heading prose-h2:mt-4 prose-h2:mb-2 prose-h3:text-body prose-h3:mt-4 prose-h3:mb-1",
  // Paragraphs & lists
  "prose-p:my-2 prose-p:text-ink prose-li:my-0.5",
  "prose-li:text-ink prose-ul:my-2 prose-ol:my-2",
  "prose-li:marker:text-ink-muted",
  "[&_li>:is(ul,ol)]:my-0.5",
  // A task's box stands where the other items have their dot
  "[&_.task-list-item]:list-none [&_.task-list-item_input]:mr-0.75 [&_.task-list-item_input]:-ml-5 [&_.task-list-item_input]:size-3.25 [&_.task-list-item_input]:relative [&_.task-list-item_input]:top-0.5",
  // Tables
  // The first column starts on the text's edge. The space above and below is the scrolling box's (MarkdownTable).
  "prose-table:my-0 prose-table:text-body [&_:is(th,td):first-child]:pl-0",
  "prose-th:border-b prose-th:border-hairline prose-th:p-2 prose-th:text-left prose-th:font-semibold prose-th:text-ink",
  "prose-td:border-b prose-td:border-hairline prose-td:p-2 prose-td:text-ink",
  "prose-thead:border-hairline prose-tr:border-hairline",
  // Code
  "prose-pre:my-3 prose-pre:bg-well prose-pre:px-3 prose-pre:py-2.5 prose-pre:rounded-md prose-pre:text-ink",
  "prose-code:text-meta",
  INLINE_CODE_CLASSES,
  // Strong / links
  "prose-strong:text-ink prose-strong:font-semibold",
  "prose-a:font-normal prose-a:text-link hover:prose-a:text-link-hover prose-a:no-underline hover:prose-a:underline",
  // Blockquotes
  "prose-blockquote:my-3 prose-blockquote:border-l-2 prose-blockquote:pl-3 prose-blockquote:border-line-strong prose-blockquote:font-normal prose-blockquote:text-ink-secondary prose-blockquote:not-italic",
  "[&_blockquote_p]:my-1 [&_blockquote_p]:text-ink-secondary [&_blockquote_p]:before:content-none [&_blockquote_p]:after:content-none",
  // Horizontal rule
  "prose-hr:my-4 prose-hr:border-hairline",
].join(" ");
