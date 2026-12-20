/**
 * Inline code in rendered markdown: no backticks (Typography adds them by default), regular weight,
 * body ink on a soft code background. Code inside a fenced block keeps the block's own look.
 */
export const INLINE_CODE_CLASSES = [
  "prose-code:before:content-none prose-code:after:content-none prose-code:font-normal prose-code:text-ink",
  "[&_:not(pre)>code]:bg-code [&_:not(pre)>code]:rounded [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-0.5 [&_:not(pre)>code]:box-decoration-clone",
].join(" ");
