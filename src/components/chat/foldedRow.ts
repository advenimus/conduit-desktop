import { COLOR_TRANSITION, cx } from "@conduit/design-system";

/**
 * The rows of a chat that open: a tool call, thinking, an error's details. The arrow stands on the column's left
 * edge and the words 24px in, where the notes of a chat have theirs. Under the pointer the fill reaches 6px past the column.
 */
export const FOLDED_HEAD = cx("-mx-1.5 flex cursor-pointer list-none gap-2 rounded-md px-1.5 focus-ring hover:bg-hover", COLOR_TRANSITION);

/** What a row holds, on a quiet surface under its words. */
export const FOLDED_BODY = "mt-1 mb-2 ml-6 overflow-auto rounded-md bg-well px-3 py-2 focus-ring";

/** Text as a tool or a provider gave it. */
export const RAW_TEXT = "allow-select font-mono text-meta whitespace-pre-wrap wrap-anywhere text-ink-secondary";
